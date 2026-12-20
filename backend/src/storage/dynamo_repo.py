"""AWS-mode repository: Amazon DynamoDB single-table design.

Keys (pk / sk):
  USER#<id>        / PROFILE         gsi1: EMAIL#<email> / USER
  SCENARIO#<id>    / META
  SIM#<id>         / META            gsi2: USERSIMS#<user_id> / <created_at>
  SIM#<id>         / OPT#<ts>#<id>   optimisation runs for a simulation
  CONFIG           / SYSTEM
  AUDIT            / <ts>#<id>

Nested documents (params, config, summary, details) are stored as JSON strings so
floats do not need Decimal conversion. Large arrays never go here: they live in S3.
Admin-wide listings use Scan with an entity filter, which is adequate for the
hackathon data volume and is documented as a scaling limitation.
"""
from __future__ import annotations

import json
from decimal import Decimal
from typing import Any

from .base import NotFound, Page, new_id, now_iso

_JSON = {"params", "config", "summary", "details", "data"}


def _enc(v: Any) -> Any:
    if isinstance(v, bool) or v is None or isinstance(v, str):
        return v
    if isinstance(v, (int, float)):
        return Decimal(str(v))
    return v


def _dec(v: Any) -> Any:
    if isinstance(v, Decimal):
        return int(v) if v == v.to_integral_value() and "." not in str(v) else float(v)
    return v


class DynamoRepository:
    backend_name = "dynamodb"

    def __init__(self, table_name: str, region: str | None = None):
        import boto3
        from boto3.dynamodb.conditions import Attr, Key

        self._Key, self._Attr = Key, Attr
        self.t = boto3.resource("dynamodb", region_name=region).Table(table_name)

    # ------------------------------------------------------------------ helpers
    def _put(self, item: dict, unique: bool = False) -> None:
        clean = {k: (json.dumps(v) if k in _JSON and v is not None else _enc(v)) for k, v in item.items() if v is not None}
        kw = {"ConditionExpression": "attribute_not_exists(pk)"} if unique else {}
        self.t.put_item(Item=clean, **kw)

    def _out(self, item: dict | None) -> dict | None:
        if item is None:
            return None
        d = {k: (json.loads(v) if k in _JSON and isinstance(v, str) else _dec(v)) for k, v in item.items()
             if k not in {"pk", "sk", "gsi1pk", "gsi1sk", "gsi2pk", "gsi2sk", "entity"}}
        return d

    def _get(self, pk: str, sk: str) -> dict | None:
        return self._out(self.t.get_item(Key={"pk": pk, "sk": sk}).get("Item"))

    def _update(self, pk: str, sk: str, fields: dict) -> dict:
        if not fields:
            return self._get(pk, sk)
        names, vals, sets = {}, {}, []
        for n, (k, v) in enumerate(fields.items()):
            names[f"#f{n}"] = k
            vals[f":v{n}"] = json.dumps(v) if k in _JSON and v is not None else _enc(v)
            sets.append(f"#f{n} = :v{n}")
        try:
            r = self.t.update_item(Key={"pk": pk, "sk": sk}, UpdateExpression="SET " + ", ".join(sets),
                                   ExpressionAttributeNames=names, ExpressionAttributeValues=vals,
                                   ConditionExpression="attribute_exists(pk)", ReturnValues="ALL_NEW")
        except self.t.meta.client.exceptions.ConditionalCheckFailedException as e:
            raise NotFound(pk) from e
        return self._out(r["Attributes"])

    def _scan(self, entity: str) -> list[dict]:
        items, kw = [], {"FilterExpression": self._Attr("entity").eq(entity)}
        while True:
            r = self.t.scan(**kw)
            items += r.get("Items", [])
            if "LastEvaluatedKey" not in r:
                return [self._out(i) for i in items]
            kw["ExclusiveStartKey"] = r["LastEvaluatedKey"]

    @staticmethod
    def _page(items: list[dict], page: int, page_size: int) -> Page:
        return Page(items=items[(page - 1) * page_size: page * page_size], total=len(items), page=page,
                    page_size=page_size)

    def ping(self) -> bool:
        self.t.load()
        return True

    # ------------------------------------------------------------------ users
    def create_user(self, email, name, password_hash, role) -> dict:
        email = email.lower()
        if self.get_user_by_email(email):
            raise ValueError("email already registered")
        uid = new_id("usr")
        self._put({"pk": f"USER#{uid}", "sk": "PROFILE", "entity": "USER", "gsi1pk": f"EMAIL#{email}", "gsi1sk": "USER",
                   "id": uid, "email": email, "name": name, "password_hash": password_hash, "role": role,
                   "is_active": True, "token_version": 0, "password_set": True, "created_at": now_iso()}, unique=True)
        return self.get_user(uid)

    def get_user(self, user_id):
        return self._get(f"USER#{user_id}", "PROFILE")

    def get_user_by_email(self, email):
        r = self.t.query(IndexName="gsi1", KeyConditionExpression=self._Key("gsi1pk").eq(f"EMAIL#{email.lower()}"))
        return self._out(r["Items"][0]) if r.get("Items") else None

    def get_user_by_google_sub(self, sub):
        # users are few; a filtered scan keeps the table design unchanged
        return next((u for u in self._scan("USER") if u.get("google_sub") == sub), None)

    def list_users(self, search, role, page, page_size):
        users = self._scan("USER")
        if search:
            s = search.lower()
            users = [u for u in users if s in u["email"] or s in u["name"].lower()]
        if role:
            users = [u for u in users if u["role"] == role]
        users.sort(key=lambda u: u["created_at"], reverse=True)
        return self._page(users, page, page_size)

    def update_user(self, user_id, **fields):
        return self._update(f"USER#{user_id}", "PROFILE", fields)

    def count_users(self):
        users = self._scan("USER")
        return {"total": len(users), "active": sum(1 for u in users if u["is_active"]),
                "active_admins": sum(1 for u in users if u["is_active"] and u["role"] == "ADMIN")}

    # ------------------------------------------------------------------ scenarios
    def create_scenario(self, rec):
        sid = rec.get("id") or new_id("scn")
        ts = now_iso()
        try:
            self._put({"pk": f"SCENARIO#{sid}", "sk": "META", "entity": "SCENARIO", "id": sid,
                       "owner_id": rec.get("owner_id"), "name": rec["name"], "description": rec.get("description", ""),
                       "params": rec["params"], "duration_h": rec["duration_h"], "time_step_min": rec["time_step_min"],
                       "is_builtin": bool(rec.get("is_builtin", False)), "published": bool(rec.get("published", False)),
                       "created_at": ts, "updated_at": ts}, unique=True)
        except self.t.meta.client.exceptions.ConditionalCheckFailedException as e:
            raise ValueError("scenario id already exists") from e
        return self.get_scenario(sid)

    def get_scenario(self, scenario_id):
        d = self._get(f"SCENARIO#{scenario_id}", "META")
        if d is not None:
            d.setdefault("owner_id", None)
        return d

    def list_scenarios(self):
        out = self._scan("SCENARIO")
        for d in out:
            d.setdefault("owner_id", None)
        return sorted(out, key=lambda s: (not s["is_builtin"], s["name"]))

    def update_scenario(self, scenario_id, **fields):
        fields["updated_at"] = now_iso()
        return self._update(f"SCENARIO#{scenario_id}", "META", fields)

    def delete_scenario(self, scenario_id):
        if self.get_scenario(scenario_id) is None:
            raise NotFound(scenario_id)
        self.t.delete_item(Key={"pk": f"SCENARIO#{scenario_id}", "sk": "META"})

    # ------------------------------------------------------------------ simulations
    def create_simulation(self, rec):
        self._put({"pk": f"SIM#{rec['id']}", "sk": "META", "entity": "SIM", "gsi2pk": f"USERSIMS#{rec['user_id']}",
                   "gsi2sk": rec["created_at"], **rec}, unique=True)
        return self.get_simulation(rec["id"])

    def get_simulation(self, sim_id):
        return self._norm_sim(self._get(f"SIM#{sim_id}", "META"))

    @staticmethod
    def _norm_sim(d):
        if d is None:
            return None
        for k in ("scenario_id", "started_at", "completed_at", "baseline_exposure", "optimized_exposure", "summary",
                  "error", "result_key", "optimization_method"):
            d.setdefault(k, None)
        return d

    def update_simulation(self, sim_id, **fields):
        return self._norm_sim(self._update(f"SIM#{sim_id}", "META", fields))

    def list_simulations(self, user_id=None, status=None, scenario=None, search=None, page=1, page_size=50,
                         sort="-created_at"):
        if user_id:
            items, kw = [], {"IndexName": "gsi2", "KeyConditionExpression": self._Key("gsi2pk").eq(f"USERSIMS#{user_id}")}
            while True:
                r = self.t.query(**kw)
                items += r.get("Items", [])
                if "LastEvaluatedKey" not in r:
                    break
                kw["ExclusiveStartKey"] = r["LastEvaluatedKey"]
            sims = [self._norm_sim(self._out(i)) for i in items]
        else:
            sims = [self._norm_sim(s) for s in self._scan("SIM")]
        if status:
            sims = [s for s in sims if s["status"] == status]
        if scenario:
            sims = [s for s in sims if scenario in (s.get("scenario_id"), s.get("scenario_name"))]
        if search:
            sims = [s for s in sims if search in s["id"]]
        col = sort.lstrip("-")
        sims.sort(key=lambda s: (s.get(col) is None, s.get(col) or ""), reverse=sort.startswith("-"))
        return self._page(sims, page, page_size)

    def all_simulations(self):
        return sorted((self._norm_sim(s) for s in self._scan("SIM")), key=lambda s: s["created_at"])

    def delete_simulation(self, sim_id):
        if self.get_simulation(sim_id) is None:
            raise NotFound(sim_id)
        r = self.t.query(KeyConditionExpression=self._Key("pk").eq(f"SIM#{sim_id}"))
        with self.t.batch_writer() as b:
            for it in r.get("Items", []):
                b.delete_item(Key={"pk": it["pk"], "sk": it["sk"]})

    # ------------------------------------------------------------------ optimisation runs
    def add_optimization_run(self, rec):
        rec = {"id": new_id("opt"), "created_at": now_iso(), **rec}
        self._put({"pk": f"SIM#{rec['simulation_id']}", "sk": f"OPT#{rec['created_at']}#{rec['id']}",
                   "entity": "OPT", **rec})
        return rec

    def list_optimization_runs(self, simulation_id=None):
        if simulation_id:
            r = self.t.query(KeyConditionExpression=self._Key("pk").eq(f"SIM#{simulation_id}") &
                             self._Key("sk").begins_with("OPT#"))
            return [self._out(i) for i in r.get("Items", [])]
        return sorted(self._scan("OPT"), key=lambda o: o["created_at"])

    # ------------------------------------------------------------------ config / audit
    def get_config(self):
        d = self._get("CONFIG", "SYSTEM")
        return d["data"] if d else None

    def set_config(self, cfg):
        self._put({"pk": "CONFIG", "sk": "SYSTEM", "entity": "CONFIG", "data": cfg, "updated_at": now_iso()})

    def add_audit(self, actor, action, target, result, details):
        ts = now_iso()
        aid = new_id("aud")
        self._put({"pk": "AUDIT", "sk": f"{ts}#{aid}", "entity": "AUDIT", "id": aid, "ts": ts, "actor": actor,
                   "action": action, "target": target, "result": result, "details": details or {}})

    def list_audit(self, action, actor, page, page_size):
        items, kw = [], {"KeyConditionExpression": self._Key("pk").eq("AUDIT"), "ScanIndexForward": False}
        while True:
            r = self.t.query(**kw)
            items += r.get("Items", [])
            if "LastEvaluatedKey" not in r:
                break
            kw["ExclusiveStartKey"] = r["LastEvaluatedKey"]
        logs = [self._out(i) for i in items]
        if action:
            logs = [log for log in logs if log["action"] == action]
        if actor:
            logs = [log for log in logs if actor in (log.get("actor") or "")]
        return self._page(logs, page, page_size)

    # ------------------------------------------------------------------ data requests
    def add_data_request(self, rec):
        ts = now_iso()
        rid = new_id("drq")
        self._put({"pk": "DATAREQ", "sk": f"{ts}#{rid}", "entity": "DATAREQ", "id": rid, "ts": ts,
                   "source": rec["source"], "kind": rec["kind"], "ok": bool(rec.get("ok")),
                   "cached": bool(rec.get("cached")), "status_code": rec.get("status_code"),
                   "duration_ms": rec.get("duration_ms"), "error": rec.get("error"), "details": rec.get("detail") or {}})

    def list_data_requests(self, limit=5000):
        items, kw = [], {"KeyConditionExpression": self._Key("pk").eq("DATAREQ"), "ScanIndexForward": False}
        while len(items) < limit:
            r = self.t.query(**kw)
            items += r.get("Items", [])
            if "LastEvaluatedKey" not in r:
                break
            kw["ExclusiveStartKey"] = r["LastEvaluatedKey"]
        out = []
        for i in items[:limit]:
            d = self._out(i)
            d["detail"] = d.pop("details", {})
            for k in ("status_code", "duration_ms", "error"):
                d.setdefault(k, None)
            out.append(d)
        return out
