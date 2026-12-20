"""Saved places CRUD + ownership; honest forgot-password; admin password reset; terms flag."""
from fastapi.testclient import TestClient

from .conftest import USER_PW


def test_places_crud_and_ownership(app_ctx, user_client):
    r = user_client.post("/api/places", json={"label": "Home", "name": "Connaught Place, New Delhi", "lat": 28.6315, "lon": 77.2167})
    assert r.status_code == 201, r.text
    pid = r.json()["id"]
    assert user_client.post("/api/places", json={"label": "home", "name": "x", "lat": 1, "lon": 1}).status_code == 409
    assert user_client.post("/api/places", json={"label": "Bad", "name": "x", "lat": 91, "lon": 1}).status_code == 422
    assert user_client.post("/api/places", json={"label": "W", "name": "x", "lat": 1, "lon": 1, "user_id": "u"}).status_code == 422
    r = user_client.patch(f"/api/places/{pid}", json={"label": "Home (new)", "lat": 28.7, "lon": 77.1})
    assert r.status_code == 200 and r.json()["label"] == "Home (new)" and r.json()["lat"] == 28.7
    assert user_client.patch(f"/api/places/{pid}", json={"lat": 1}).status_code == 422
    assert [p["id"] for p in user_client.get("/api/places").json()["items"]] == [pid]
    # another user sees nothing and cannot touch it
    app, ctx = app_ctx
    with TestClient(app) as c2:
        reg = c2.post("/api/auth/register", json={"email": "other@example.org", "name": "Other", "password": "OtherPass1234"})
        c2.headers["x-visim-csrf"] = reg.json()["csrf_token"]
        assert c2.get("/api/places").json()["items"] == []
        assert c2.delete(f"/api/places/{pid}").status_code == 404
    assert user_client.delete(f"/api/places/{pid}").status_code == 204
    assert user_client.get("/api/places").json()["items"] == []


def test_places_require_login(app_ctx):
    with TestClient(app_ctx[0]) as c:
        assert c.get("/api/places").status_code == 401


def test_forgot_password_is_honest_and_uniform(app_ctx):
    with TestClient(app_ctx[0]) as c:
        a = c.post("/api/auth/forgot-password", json={"email": "user@example.org"}).json()
        b = c.post("/api/auth/forgot-password", json={"email": "nobody@example.org"}).json()
        assert a == b and a["email_delivery"] is False and "not available" in a["message"]


def test_admin_reset_password(app_ctx, user_client, admin_client):
    app, ctx = app_ctx
    u = ctx.repo.get_user_by_email("user@example.org")
    r = admin_client.post(f"/api/admin/users/{u['id']}/reset-password")
    assert r.status_code == 200
    temp = r.json()["temporary_password"]
    assert len(temp) == 14
    with TestClient(app) as c:
        assert c.post("/api/auth/user/login", json={"email": "user@example.org", "password": USER_PW}).status_code == 401
        assert c.post("/api/auth/user/login", json={"email": "user@example.org", "password": temp}).status_code == 200
    rows = repr(ctx.repo._q("SELECT * FROM audit_logs"))
    assert "admin.password_reset" in rows and temp not in rows


def test_user_cannot_reset_passwords(app_ctx, user_client):
    u = app_ctx[1].repo.get_user_by_email("user@example.org")
    assert user_client.post(f"/api/admin/users/{u['id']}/reset-password").status_code == 403


def test_terms_acceptance_recorded(app_ctx):
    app, ctx = app_ctx
    with TestClient(app) as c:
        r = c.post("/api/auth/register", json={"email": "t@example.org", "name": "T", "password": "TermsPass1234", "accepted_terms": True})
        assert r.status_code == 201, r.text
    assert ctx.repo.get_user_by_email("t@example.org").get("terms_accepted_at")
