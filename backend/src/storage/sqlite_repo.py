"""Local-mode repository: SQLite (stdlib sqlite3)."""
from __future__ import annotations

import json
import sqlite3
import threading
from pathlib import Path
from typing import Any

from .base import NotFound, Page, new_id, now_iso

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('USER','ADMIN')), is_active INTEGER NOT NULL DEFAULT 1,
  token_version INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, last_login_at TEXT);
CREATE TABLE IF NOT EXISTS scenarios (
  id TEXT PRIMARY KEY, owner_id TEXT, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  params TEXT NOT NULL, duration_h REAL NOT NULL, time_step_min INTEGER NOT NULL,
  is_builtin INTEGER NOT NULL DEFAULT 0, published INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS simulations (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, scenario_id TEXT, scenario_name TEXT NOT NULL,
  status TEXT NOT NULL, config TEXT NOT NULL, created_at TEXT NOT NULL, started_at TEXT, completed_at TEXT,
  duration_h REAL, resource_budget REAL, optimization_method TEXT, baseline_exposure REAL,
  optimized_exposure REAL, summary TEXT, error TEXT, execution_env TEXT, result_key TEXT);
CREATE INDEX IF NOT EXISTS ix_sim_user ON simulations(user_id);
CREATE TABLE IF NOT EXISTS optimization_runs (
  id TEXT PRIMARY KEY, simulation_id TEXT NOT NULL, user_id TEXT NOT NULL, method TEXT NOT NULL,
  status TEXT NOT NULL, budget REAL, resource_cost REAL, baseline_exposure REAL, exposure REAL,
  improvement_pct REAL, computation_time_s REAL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS config (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS data_requests (
  id TEXT PRIMARY KEY, ts TEXT NOT NULL, source TEXT NOT NULL, kind TEXT NOT NULL, ok INTEGER NOT NULL,
  cached INTEGER NOT NULL, status_code INTEGER, duration_ms REAL, error TEXT, detail TEXT);
CREATE INDEX IF NOT EXISTS ix_dreq_ts ON data_requests(ts);
CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY, ts TEXT NOT NULL, actor TEXT, action TEXT NOT NULL, target TEXT, result TEXT NOT NULL,
  details TEXT);
"""

_JSON_COLS = {"params", "config", "summary", "details", "data", "detail"}
_SIM_SORT = {"created_at", "completed_at", "status", "scenario_name", "baseline_exposure", "optimized_exposure"}


class SQLiteRepository:
    backend_name = "sqlite"

    def __init__(self, path: Path | str):
        if str(path) != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        self._db = sqlite3.connect(str(path), check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        self._db.execute("PRAGMA journal_mode=WAL" if str(path) != ":memory:" else "PRAGMA foreign_keys=ON")
        self._lock = threading.RLock()
        with self._lock:
            self._db.executescript(SCHEMA)
            self._migrate()
            self._db.commit()

    def _migrate(self) -> None:
        """Additive, idempotent migrations for databases created by earlier versions."""
        cols = {r[1] for r in self._db.execute("PRAGMA table_info(users)")}
        for name, ddl in (("google_sub", "TEXT"), ("google_email", "TEXT"), ("google_linked_at", "TEXT"),
                          ("password_set", "INTEGER NOT NULL DEFAULT 1"), ("terms_accepted_at", "TEXT")):
            if name not in cols:
                self._db.execute(f"ALTER TABLE users ADD COLUMN {name} {ddl}")
        self._db.execute("CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL")

    # ---------------------------------------------------------------- helpers
    def _row(self, r: sqlite3.Row | None) -> dict | None:
        if r is None:
            return None
        d = dict(r)
        for k in list(d):
            if k in _JSON_COLS and d[k] is not None:
                d[k] = json.loads(d[k])
            if k in {"is_active", "is_builtin", "published", "ok", "cached", "password_set"}:
                d[k] = bool(d[k])
        return d

    def _q(self, sql: str, args: tuple = ()) -> list[dict]:
        with self._lock:
            return [self._row(r) for r in self._db.execute(sql, args).fetchall()]

    def _x(self, sql: str, args: tuple = ()) -> int:
        with self._lock:
            cur = self._db.execute(sql, args)
            self._db.commit()
            return cur.rowcount

    def _update(self, table: str, key: str, fields: dict[str, Any]) -> None:
        if not fields:
            return
        cols = ", ".join(f"{k} = ?" for k in fields)
        vals = tuple(json.dumps(v) if k in _JSON_COLS and v is not None else v for k, v in fields.items())
        if self._x(f"UPDATE {table} SET {cols} WHERE id = ?", vals + (key,)) == 0:
            raise NotFound(f"{table}/{key}")

    def ping(self) -> bool:
        return self._q("SELECT 1 AS ok")[0]["ok"] == 1

    # ---------------------------------------------------------------- users
    def create_user(self, email: str, name: str, password_hash: str, role: str) -> dict:
        uid = new_id("usr")
        try:
            self._x("INSERT INTO users (id,email,name,password_hash,role,created_at) VALUES (?,?,?,?,?,?)",
                    (uid, email.lower(), name, password_hash, role, now_iso()))
        except sqlite3.IntegrityError as e:
            raise ValueError("email already registered") from e
        return self.get_user(uid)

    def get_user(self, user_id: str) -> dict | None:
        r = self._q("SELECT * FROM users WHERE id = ?", (user_id,))
        return r[0] if r else None

    def get_user_by_email(self, email: str) -> dict | None:
        r = self._q("SELECT * FROM users WHERE email = ?", (email.lower(),))
        return r[0] if r else None

    def get_user_by_google_sub(self, sub: str) -> dict | None:
        r = self._q("SELECT * FROM users WHERE google_sub = ?", (sub,))
        return r[0] if r else None

    def list_users(self, search: str | None, role: str | None, page: int, page_size: int) -> Page:
        where, args = [], []
        if search:
            where.append("(email LIKE ? OR name LIKE ?)")
            args += [f"%{search}%", f"%{search}%"]
        if role:
            where.append("role = ?")
            args.append(role)
        w = (" WHERE " + " AND ".join(where)) if where else ""
        total = self._q(f"SELECT COUNT(*) AS c FROM users{w}", tuple(args))[0]["c"]
        items = self._q(f"SELECT * FROM users{w} ORDER BY created_at DESC LIMIT ? OFFSET ?",
                        tuple(args) + (page_size, (page - 1) * page_size))
        return Page(items=items, total=total, page=page, page_size=page_size)

    def update_user(self, user_id: str, **fields: Any) -> dict:
        for b in ("is_active", "password_set"):
            if b in fields:
                fields[b] = int(bool(fields[b]))
        self._update("users", user_id, fields)
        return self.get_user(user_id)

    def count_users(self) -> dict:
        r = self._q("SELECT COUNT(*) AS total, SUM(is_active) AS active, "
                    "SUM(CASE WHEN role='ADMIN' AND is_active=1 THEN 1 ELSE 0 END) AS active_admins FROM users")[0]
        return {k: int(v or 0) for k, v in r.items()}

    # ---------------------------------------------------------------- scenarios
    def create_scenario(self, rec: dict) -> dict:
        sid = rec.get("id") or new_id("scn")
        ts = now_iso()
        try:
            self._x("INSERT INTO scenarios (id,owner_id,name,description,params,duration_h,time_step_min,is_builtin,"
                    "published,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                    (sid, rec.get("owner_id"), rec["name"], rec.get("description", ""), json.dumps(rec["params"]),
                     rec["duration_h"], rec["time_step_min"], int(rec.get("is_builtin", False)),
                     int(rec.get("published", False)), ts, ts))
        except sqlite3.IntegrityError as e:
            raise ValueError("scenario id already exists") from e
        return self.get_scenario(sid)

    def get_scenario(self, scenario_id: str) -> dict | None:
        r = self._q("SELECT * FROM scenarios WHERE id = ?", (scenario_id,))
        return r[0] if r else None

    def list_scenarios(self) -> list[dict]:
        return self._q("SELECT * FROM scenarios ORDER BY is_builtin DESC, name")

    def update_scenario(self, scenario_id: str, **fields: Any) -> dict:
        for k in ("published", "is_builtin"):
            if k in fields:
                fields[k] = int(bool(fields[k]))
        fields["updated_at"] = now_iso()
        self._update("scenarios", scenario_id, fields)
        return self.get_scenario(scenario_id)

    def delete_scenario(self, scenario_id: str) -> None:
        if self._x("DELETE FROM scenarios WHERE id = ?", (scenario_id,)) == 0:
            raise NotFound(scenario_id)

    # ---------------------------------------------------------------- simulations
    def create_simulation(self, rec: dict) -> dict:
        cols = ["id", "user_id", "scenario_id", "scenario_name", "status", "config", "created_at", "duration_h",
                "resource_budget", "optimization_method", "execution_env"]
        self._x(f"INSERT INTO simulations ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})",
                tuple(json.dumps(rec[c]) if c in _JSON_COLS else rec.get(c) for c in cols))
        return self.get_simulation(rec["id"])

    def get_simulation(self, sim_id: str) -> dict | None:
        r = self._q("SELECT * FROM simulations WHERE id = ?", (sim_id,))
        return r[0] if r else None

    def update_simulation(self, sim_id: str, **fields: Any) -> dict:
        self._update("simulations", sim_id, fields)
        return self.get_simulation(sim_id)

    def list_simulations(self, user_id=None, status=None, scenario=None, search=None, page=1, page_size=50,
                         sort="-created_at") -> Page:
        where, args = [], []
        for col, val in (("user_id", user_id), ("status", status)):
            if val:
                where.append(f"{col} = ?")
                args.append(val)
        if scenario:
            where.append("(scenario_id = ? OR scenario_name = ?)")
            args += [scenario, scenario]
        if search:
            where.append("id LIKE ?")
            args.append(f"%{search}%")
        w = (" WHERE " + " AND ".join(where)) if where else ""
        desc = sort.startswith("-")
        col = sort.lstrip("-")
        if col not in _SIM_SORT:
            col = "created_at"
        total = self._q(f"SELECT COUNT(*) AS c FROM simulations{w}", tuple(args))[0]["c"]
        items = self._q(f"SELECT * FROM simulations{w} ORDER BY {col} {'DESC' if desc else 'ASC'} LIMIT ? OFFSET ?",
                        tuple(args) + (page_size, (page - 1) * page_size))
        return Page(items=items, total=total, page=page, page_size=page_size)

    def all_simulations(self) -> list[dict]:
        return self._q("SELECT * FROM simulations ORDER BY created_at")

    def delete_simulation(self, sim_id: str) -> None:
        with self._lock:
            self._db.execute("DELETE FROM optimization_runs WHERE simulation_id = ?", (sim_id,))
            n = self._db.execute("DELETE FROM simulations WHERE id = ?", (sim_id,)).rowcount
            self._db.commit()
        if n == 0:
            raise NotFound(sim_id)

    # ---------------------------------------------------------------- optimisation runs
    def add_optimization_run(self, rec: dict) -> dict:
        rec = {"id": new_id("opt"), "created_at": now_iso(), **rec}
        cols = list(rec)
        self._x(f"INSERT INTO optimization_runs ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})",
                tuple(rec.values()))
        return rec

    def list_optimization_runs(self, simulation_id: str | None = None) -> list[dict]:
        if simulation_id:
            return self._q("SELECT * FROM optimization_runs WHERE simulation_id = ? ORDER BY created_at", (simulation_id,))
        return self._q("SELECT * FROM optimization_runs ORDER BY created_at")

    # ---------------------------------------------------------------- config
    def get_config(self) -> dict | None:
        r = self._q("SELECT data FROM config WHERE id = 1")
        return r[0]["data"] if r else None

    def set_config(self, cfg: dict) -> None:
        self._x("INSERT INTO config (id, data, updated_at) VALUES (1, ?, ?) "
                "ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
                (json.dumps(cfg), now_iso()))

    # ---------------------------------------------------------------- audit
    def add_audit(self, actor, action, target, result, details) -> None:
        self._x("INSERT INTO audit_logs (id, ts, actor, action, target, result, details) VALUES (?,?,?,?,?,?,?)",
                (new_id("aud"), now_iso(), actor, action, target, result, json.dumps(details or {})))

    def list_audit(self, action, actor, page, page_size) -> Page:
        where, args = [], []
        if action:
            where.append("action = ?")
            args.append(action)
        if actor:
            where.append("actor LIKE ?")
            args.append(f"%{actor}%")
        w = (" WHERE " + " AND ".join(where)) if where else ""
        total = self._q(f"SELECT COUNT(*) AS c FROM audit_logs{w}", tuple(args))[0]["c"]
        items = self._q(f"SELECT * FROM audit_logs{w} ORDER BY ts DESC, rowid DESC LIMIT ? OFFSET ?",
                        tuple(args) + (page_size, (page - 1) * page_size))
        return Page(items=items, total=total, page=page, page_size=page_size)

    # ---------------------------------------------------------------- data requests
    def add_data_request(self, rec: dict) -> None:
        self._x("INSERT INTO data_requests (id, ts, source, kind, ok, cached, status_code, duration_ms, error, detail) "
                "VALUES (?,?,?,?,?,?,?,?,?,?)",
                (new_id("drq"), now_iso(), rec["source"], rec["kind"], int(bool(rec.get("ok"))),
                 int(bool(rec.get("cached"))), rec.get("status_code"), rec.get("duration_ms"), rec.get("error"),
                 json.dumps(rec.get("detail") or {})))

    def list_data_requests(self, limit: int = 5000) -> list[dict]:
        return self._q("SELECT * FROM data_requests ORDER BY ts DESC, rowid DESC LIMIT ?", (limit,))
