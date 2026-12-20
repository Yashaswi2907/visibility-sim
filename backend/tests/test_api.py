import csv
import io
import json

from fastapi.testclient import TestClient

from .conftest import ADMIN_PW, USER_PW, bearer_client


def submit(c, **kw):
    body = {"scenario_id": "moving-fog-front", "resource_budget": 30, "optimizer": "both", "duration_h": 4, **kw}
    return c.post("/api/simulations", json=body)


# ---------------------------------------------------------------- authentication
def test_register_creates_user_and_hashes(app_ctx, user_client):
    _, ctx = app_ctx
    u = ctx.repo.get_user_by_email("user@example.org")
    assert u["role"] == "USER"
    assert u["password_hash"].startswith("$argon2id$") and USER_PW not in u["password_hash"]


def test_public_registration_cannot_create_admin(client):
    r = client.post("/api/auth/register", json={"email": "x@example.org", "name": "X", "password": "GoodPass123",
                                                "role": "ADMIN"})
    assert r.status_code == 422


def test_weak_password_and_duplicate_rejected(client, user_client):
    assert client.post("/api/auth/register", json={"email": "w@example.org", "name": "W",
                                                   "password": "alllowercase1"}).status_code == 422
    assert client.post("/api/auth/register", json={"email": "user@example.org", "name": "U",
                                                   "password": "GoodPass123"}).status_code == 409


def test_login_portals_are_separate(app_ctx, user_client):
    app, _ = app_ctx
    c = TestClient(app)
    assert c.post("/api/auth/user/login", json={"email": "user@example.org", "password": USER_PW}).json()["redirect"] == "/user/dashboard"
    assert c.post("/api/auth/admin/login", json={"email": "admin@example.org", "password": ADMIN_PW}).json()["redirect"] == "/admin/dashboard"
    assert c.post("/api/auth/admin/login", json={"email": "user@example.org", "password": USER_PW}).status_code == 403
    assert c.post("/api/auth/user/login", json={"email": "admin@example.org", "password": ADMIN_PW}).status_code == 403
    assert c.post("/api/auth/user/login", json={"email": "user@example.org", "password": "WrongPass123"}).status_code == 401


def test_login_rate_limited(client, user_client):
    codes = [client.post("/api/auth/user/login", json={"email": "user@example.org", "password": "Nope12345XX"}).status_code
             for _ in range(10)]
    assert 429 in codes


def test_csrf_required_for_cookie_writes(app_ctx, user_client):
    del user_client.headers["x-visim-csrf"]
    assert user_client.post("/api/auth/logout").status_code == 403


def test_logout_revokes_session(user_client):
    assert user_client.get("/api/auth/me").status_code == 200
    token = user_client.cookies.get("visim_session")
    assert user_client.post("/api/auth/logout").status_code == 200
    r = user_client.get("/api/auth/me", headers={"authorization": f"Bearer {token}"})
    assert r.status_code == 401


def test_change_password(app_ctx, user_client):
    r = user_client.post("/api/auth/change-password", json={"current_password": "bad", "new_password": "NewPass12345"})
    assert r.status_code == 400
    user_client.headers["x-visim-csrf"] = user_client.cookies.get("visim_csrf")
    r = user_client.post("/api/auth/change-password", json={"current_password": USER_PW, "new_password": "NewPass12345"})
    assert r.status_code == 200
    bearer_client(app_ctx[0], "user@example.org", "NewPass12345", "user")


# ---------------------------------------------------------------- authorisation
def test_user_cannot_access_admin(user_client):
    for path in ("/api/admin/dashboard", "/api/admin/users", "/api/admin/system-health", "/api/admin/audit-logs"):
        assert user_client.get(path).status_code == 403
    assert user_client.patch("/api/admin/configuration", json={"values": {}}).status_code == 403


def test_unauthenticated_rejected(client):
    assert client.get("/api/user/dashboard").status_code == 401
    assert client.get("/api/scenarios").status_code == 401


def test_admin_cannot_use_user_panel_endpoints(admin_client):
    assert admin_client.get("/api/user/dashboard").status_code == 403


def test_user_cannot_self_promote(user_client, app_ctx):
    me = user_client.get("/api/auth/me").json()["user"]
    assert user_client.patch(f"/api/admin/users/{me['id']}/role", json={"role": "ADMIN"}).status_code == 403
    assert user_client.patch("/api/user/profile", json={"name": "X", "role": "ADMIN"}).status_code == 422
    assert app_ctx[1].repo.get_user(me["id"])["role"] == "USER"


# ---------------------------------------------------------------- scenarios
def test_scenarios_visibility_and_ownership(app_ctx, user_client, admin_client):
    items = user_client.get("/api/scenarios").json()["items"]
    assert {s["id"] for s in items} >= {"dense-winter-fog", "mountain-winter", "moving-fog-front", "clear-to-fog"}
    r = user_client.post("/api/user/scenarios", json={"name": "Mine", "params": {"base_rh_pct": 95}})
    assert r.status_code == 201
    sid = r.json()["id"]
    other = TestClient(app_ctx[0])
    other.post("/api/auth/register", json={"email": "o@example.org", "name": "O", "password": "OtherPass123"})
    other.headers["x-visim-csrf"] = other.cookies.get("visim_csrf")
    assert other.get(f"/api/scenarios/{sid}").status_code == 404
    assert other.patch(f"/api/user/scenarios/{sid}", json={"name": "hack"}).status_code == 404
    assert other.delete(f"/api/user/scenarios/{sid}").status_code == 404
    assert user_client.patch(f"/api/user/scenarios/{sid}", json={"name": "Mine v2"}).json()["name"] == "Mine v2"
    assert user_client.patch("/api/user/scenarios/dense-winter-fog", json={"name": "x"}).status_code == 404
    # admin unpublishes a built-in: users no longer see it
    assert admin_client.patch("/api/admin/scenarios/clear-to-fog", json={"published": False}).status_code == 200
    assert "clear-to-fog" not in {s["id"] for s in user_client.get("/api/scenarios").json()["items"]}
    assert admin_client.delete("/api/admin/scenarios/clear-to-fog").status_code == 409
    assert user_client.delete(f"/api/user/scenarios/{sid}").status_code == 204


def test_invalid_scenario_params_rejected(user_client):
    r = user_client.post("/api/user/scenarios", json={"name": "Bad", "params": {"base_rh_pct": 140}})
    assert r.status_code == 422


# ---------------------------------------------------------------- simulations
def test_simulation_end_to_end(app_ctx, user_client):
    r = submit(user_client)
    assert r.status_code == 202, r.text
    sid = r.json()["id"]
    sim = user_client.get(f"/api/simulations/{sid}").json()
    assert sim["status"] == "COMPLETED", sim
    res = user_client.get(f"/api/simulations/{sid}/results").json()
    assert set(res["optimization"]["runs"]) == {"none", "greedy", "milp"}
    milp = res["optimization"]["runs"]["milp"]
    assert milp["status"] == "optimal" and milp["resource_cost"] <= 30
    assert len(res["result"]["series"]["fog"]) == len(res["result"]["times_h"])
    # re-optimise with another budget
    r = user_client.post(f"/api/simulations/{sid}/optimize", json={"method": "greedy", "resource_budget": 5})
    assert r.status_code == 200 and r.json()["report"]["resource_cost"] <= 5
    # exports
    for fmt, ctype in (("json", "application/json"), ("csv_timeseries", "text/csv"), ("csv_risk", "text/csv"),
                       ("optimization", "application/json"), ("pdf", "application/pdf")):
        e = user_client.get(f"/api/simulations/{sid}/export", params={"format": fmt})
        assert e.status_code == 200 and e.headers["content-type"].startswith(ctype), fmt
    rows = list(csv.reader(io.StringIO(user_client.get(f"/api/simulations/{sid}/export",
                                                       params={"format": "csv_timeseries"}).text)))
    assert rows[0][0] == "time_h" and len(rows) > 100
    assert user_client.get(f"/api/simulations/{sid}/export", params={"format": "pdf"}).content[:4] == b"%PDF"
    assert json.loads(user_client.get(f"/api/simulations/{sid}/export").content)["limitations"]
    # history + dashboard reflect stored data
    assert user_client.get("/api/simulations/history").json()["total"] == 1
    d = user_client.get("/api/user/dashboard").json()
    assert d["total_simulations"] == 1 and d["completed_simulations"] == 1 and d["latest_optimization"]


def test_dashboard_empty_state(user_client):
    d = user_client.get("/api/user/dashboard").json()
    assert d["total_simulations"] == 0 and d["most_recent"] is None and d["average_modelled_visibility_m"] is None


def test_user_cannot_access_other_users_simulation(app_ctx, user_client):
    sid = submit(user_client).json()["id"]
    other = bearer_client(app_ctx[0], "admin@example.org", ADMIN_PW, "admin")  # admin can read
    assert other.get(f"/api/simulations/{sid}").status_code == 200
    c = TestClient(app_ctx[0])
    c.post("/api/auth/register", json={"email": "o2@example.org", "name": "O", "password": "OtherPass123"})
    c.headers["x-visim-csrf"] = c.cookies.get("visim_csrf")
    for path in (f"/api/simulations/{sid}", f"/api/simulations/{sid}/results", f"/api/simulations/{sid}/export"):
        assert c.get(path).status_code == 404
    assert c.delete(f"/api/simulations/{sid}").status_code == 404
    assert c.get("/api/simulations/history").json()["total"] == 0


def test_custom_params_and_validation(user_client):
    assert submit(user_client, scenario_id=None, params={"network_size": 12, "base_rh_pct": 98}).status_code == 202
    assert submit(user_client, scenario_id=None).status_code == 422
    assert submit(user_client, scenario_id="does-not-exist").status_code == 404
    assert submit(user_client, resource_budget=-1).status_code == 422
    assert submit(user_client, scenario_id=None, params={"network_size": 40}).status_code == 422  # admin max 30


def test_failed_job_is_recorded(app_ctx, user_client, monkeypatch):
    import src.services.jobs as jobs

    def boom(*a, **k):
        raise RuntimeError("synthetic failure")

    monkeypatch.setattr(jobs, "run_simulation", boom)
    sid = submit(user_client).json()["id"]
    sim = user_client.get(f"/api/simulations/{sid}").json()
    assert sim["status"] == "FAILED" and "synthetic failure" in sim["error"]
    assert user_client.get(f"/api/simulations/{sid}/results").status_code == 409


def test_delete_own_simulation(user_client):
    sid = submit(user_client).json()["id"]
    assert user_client.delete(f"/api/simulations/{sid}").status_code == 204
    assert user_client.get(f"/api/simulations/{sid}").status_code == 404


# ---------------------------------------------------------------- admin
def test_admin_dashboard_and_management(app_ctx, user_client, admin_client):
    sid = submit(user_client).json()["id"]
    d = admin_client.get("/api/admin/dashboard").json()
    assert d["users"]["total"] == 2 and d["simulations"]["completed"] == 1 and d["optimization_runs"] == 2
    users = admin_client.get("/api/admin/users", params={"search": "user@"}).json()
    assert users["total"] == 1
    uid = users["items"][0]["id"]
    assert admin_client.get(f"/api/admin/users/{uid}").json()["simulation_stats"]["COMPLETED"] == 1
    assert admin_client.get("/api/admin/users", params={"role": "ADMIN"}).json()["total"] == 1
    sims = admin_client.get("/api/admin/simulations", params={"status": "COMPLETED"}).json()
    assert sims["items"][0]["id"] == sid and sims["items"][0]["user_email"] == "user@example.org"
    opt = admin_client.get("/api/admin/optimization").json()
    assert opt["milp"]["runs"] == 1 and opt["greedy"]["succeeded"] == 1
    an = admin_client.get("/api/admin/analytics").json()
    assert an["completion_rate_pct"] == 100.0 and an["scenario_popularity"][0]["count"] == 1
    # deactivate user -> their session dies
    assert admin_client.patch(f"/api/admin/users/{uid}/status", json={"is_active": False}).status_code == 200
    assert user_client.get("/api/auth/me").status_code == 401
    # admin delete needs confirmation
    assert admin_client.delete(f"/api/simulations/{sid}").status_code == 428
    assert admin_client.delete(f"/api/simulations/{sid}", params={"confirm": True}).status_code == 204
    actions = {a["action"] for a in admin_client.get("/api/admin/audit-logs", params={"page_size": 100}).json()["items"]}
    assert {"user.register", "auth.admin_login", "simulation.submit", "admin.user_status", "simulation.delete"} <= actions


def test_final_admin_protected(app_ctx, admin_client):
    me = admin_client.get("/api/auth/me").json()["user"]
    assert admin_client.patch(f"/api/admin/users/{me['id']}/role", json={"role": "USER"}).status_code == 409
    assert admin_client.patch(f"/api/admin/users/{me['id']}/status", json={"is_active": False}).status_code == 409


def test_admin_role_change_and_config(app_ctx, user_client, admin_client):
    uid = user_client.get("/api/auth/me").json()["user"]["id"]
    assert admin_client.patch(f"/api/admin/users/{uid}/role", json={"role": "ADMIN"}).json()["role"] == "ADMIN"
    bad = admin_client.patch("/api/admin/configuration", json={"values": {"risk_high": 90, "risk_critical": 80}})
    assert bad.status_code == 422
    assert admin_client.patch("/api/admin/configuration", json={"values": {"secret": 1}}).status_code == 422
    ok = admin_client.patch("/api/admin/configuration", json={"values": {"default_resource_budget": 55}})
    assert ok.status_code == 200 and ok.json()["changes"]["default_resource_budget"]["to"] == 55
    logs = admin_client.get("/api/admin/audit-logs", params={"action": "admin.config_change"}).json()["items"]
    assert logs and "password" not in json.dumps(logs).lower()


def test_cancel_queued_job(app_ctx, user_client, admin_client):
    app_ctx[1].dispatcher.hold = True
    sid = submit(user_client).json()["id"]
    assert admin_client.post(f"/api/admin/simulations/{sid}/cancel").json()["status"] == "CANCELLED"
    app_ctx[1].dispatcher.hold = False
    from src.services.jobs import execute_job
    assert execute_job(app_ctx[1].repo, app_ctx[1].blobs, sid, "local")["status"] == "CANCELLED"


def test_system_health_truthful_in_local_mode(admin_client):
    h = admin_client.get("/api/admin/system-health").json()
    assert h["mode"] == "LOCAL"
    by = {c["service"]: c for c in h["checks"]}
    assert by["simulation_engine"]["status"] == "ok" and by["optimization_solver"]["status"] == "ok"
    assert by["aws_lambda_worker"]["status"] == "not_configured"
    assert by["cloudwatch_logs"]["status"] == "not_configured"


def test_structured_errors(client):
    r = client.get("/api/simulations/nope")
    assert r.status_code == 401 and r.json()["error"]["message"]


def test_public_preview_is_real_engine_output(client):
    r = client.get("/api/public/preview")
    assert r.status_code == 200
    res = r.json()["result"]
    assert len(res["series"]["fog"]) == len(res["times_h"]) and res["summary"]["segments"] >= 12
    assert "seed 42" in r.json()["generated_by"]
