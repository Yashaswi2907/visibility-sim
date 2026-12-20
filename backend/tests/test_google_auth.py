"""Google sign-in: the real google-auth verification code runs against tokens signed with a
test RSA key (only the download of Google's public certificates is replaced)."""
import datetime as dt
import time

import jwt
import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
from fastapi.testclient import TestClient

from src.auth.security import hash_password

from .conftest import ADMIN_PW, USER_PW

CLIENT_ID = "1234567890-test.apps.googleusercontent.com"
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "test-google")])
CERT = (x509.CertificateBuilder().subject_name(_name).issuer_name(_name).public_key(KEY.public_key())
        .serial_number(1).not_valid_before(dt.datetime(2020, 1, 1)).not_valid_after(dt.datetime(2040, 1, 1))
        .sign(KEY, hashes.SHA256()))
PEM_CERT = CERT.public_bytes(serialization.Encoding.PEM).decode()
PEM_KEY = KEY.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048).private_bytes(
    serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())


def token(sub="g-1001", email="traveller@gmail.com", verified=True, aud=CLIENT_ID, iss="https://accounts.google.com",
          exp_in=3600, key=PEM_KEY, name="Tara Traveller"):
    now = int(time.time())
    claims = {"iss": iss, "aud": aud, "sub": sub, "email": email, "email_verified": verified, "name": name,
              "iat": now - 5, "exp": now + exp_in}
    return jwt.encode(claims, key, algorithm="RS256", headers={"kid": "test-kid"})


@pytest.fixture()
def gapp(app_ctx, monkeypatch):
    import google.oauth2.id_token as gid
    monkeypatch.setattr(gid, "_fetch_certs", lambda request, url: {"test-kid": PEM_CERT})
    app, ctx = app_ctx
    object.__setattr__(ctx.settings, "google_client_ids", (CLIENT_ID,))
    return app, ctx


def g(client, tok, portal="user"):
    return client.post("/api/auth/google", json={"credential": tok, "portal": portal})


def test_providers_reports_config(gapp):
    with TestClient(gapp[0]) as c:
        assert c.get("/api/auth/providers").json() == {"google": {"enabled": True, "client_id": CLIENT_ID}}


def test_not_configured(app_ctx):
    with TestClient(app_ctx[0]) as c:
        assert c.get("/api/auth/providers").json()["google"]["enabled"] is False
        assert g(c, token()).status_code == 503


def test_new_google_user_is_created_as_user_and_gets_a_session(gapp):
    app, ctx = gapp
    with TestClient(app) as c:
        r = g(c, token())
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["user"]["role"] == "USER" and body["redirect"] == "/user/dashboard"
        assert body["user"]["auth_methods"] == ["google"] and body["user"]["email"] == "traveller@gmail.com"
        assert c.cookies.get("visim_session") or any("session" in k for k in c.cookies.keys())
        c.headers["x-visim-csrf"] = body["csrf_token"]
        assert c.get("/api/auth/me").json()["user"]["name"] == "Tara Traveller"
        # existing session mechanism: CSRF still required for writes, logout revokes
        del c.headers["x-visim-csrf"]
        assert c.post("/api/auth/logout").status_code == 403
        c.headers["x-visim-csrf"] = body["csrf_token"]
        assert c.post("/api/auth/logout").status_code == 200
        assert c.get("/api/auth/me").status_code == 401
        # second sign-in finds the same account (no duplicate)
        assert g(c, token()).json()["user"]["id"] == body["user"]["id"]
    assert ctx.repo.list_users("traveller", None, 1, 10)["total"] == 1
    acts = [a["action"] for a in ctx.repo._q("SELECT action FROM audit_logs")]
    assert "user.register" in acts and "auth.user_login" in acts


def test_google_only_account_cannot_password_login(gapp):
    app, _ = gapp
    with TestClient(app) as c:
        g(c, token())
        assert c.post("/api/auth/user/login", json={"email": "traveller@gmail.com", "password": "anything"}).status_code == 401


@pytest.mark.parametrize("bad, reason", [
    (dict(aud="someone-else.apps.googleusercontent.com"), "audience"),
    (dict(exp_in=-3600), "expired"),
    (dict(verified=False), "unverified"),
    (dict(iss="https://evil.example.com"), "issuer"),
    (dict(key=OTHER_KEY), "signature"),
])
def test_invalid_tokens_are_rejected(gapp, bad, reason):
    app, ctx = gapp
    with TestClient(app) as c:
        r = g(c, token(**bad))
        assert r.status_code == 401, (reason, r.text)
        assert "session" not in " ".join(c.cookies.keys())
    assert ctx.repo.get_user_by_email("traveller@gmail.com") is None


def test_garbage_and_extra_fields_rejected(gapp):
    with TestClient(gapp[0]) as c:
        assert g(c, "x" * 40).status_code == 401
        r = c.post("/api/auth/google", json={"credential": token(), "role": "ADMIN"})
        assert r.status_code == 422


def test_admin_page_never_creates_or_promotes(gapp):
    app, ctx = gapp
    with TestClient(app) as c:
        r = g(c, token(sub="g-new", email="stranger@gmail.com"), "admin")
        assert r.status_code == 403 and r.json()["error"]["message"] == "This Google account is not authorized for administrator access."
        assert ctx.repo.get_user_by_email("stranger@gmail.com") is None
        # a normal Google user trying the admin page
        assert g(c, token()).status_code == 200
        r = g(c, token(), "admin")
        assert r.status_code == 403 and "not authorized for administrator" in r.json()["error"]["message"]
    assert ctx.repo.get_user_by_email("traveller@gmail.com")["role"] == "USER"


def test_existing_password_account_requires_password_to_link_and_keeps_data(gapp):
    app, ctx = gapp
    u = ctx.repo.create_user("pat@gmail.com", "Pat", hash_password(USER_PW), "USER")
    with TestClient(app) as c:
        r = g(c, token(sub="g-pat", email="pat@gmail.com"))
        assert r.status_code == 409
        d = r.json()["error"]["message"]
        assert d["code"] == "link_required" and d["email"] == "pat@gmail.com"
        assert ctx.repo.get_user(u["id"]).get("google_sub") is None           # nothing linked yet
        assert c.post("/api/auth/google/link", json={"link_token": d["link_token"], "password": "WrongPass999"}).status_code == 401
        r = c.post("/api/auth/google/link", json={"link_token": d["link_token"], "password": USER_PW})
        assert r.status_code == 200, r.text
        assert r.json()["user"]["id"] == u["id"] and set(r.json()["user"]["auth_methods"]) == {"password", "google"}
        # afterwards Google alone signs in to the same account; password still works
        assert g(c, token(sub="g-pat", email="pat@gmail.com")).json()["user"]["id"] == u["id"]
        assert c.post("/api/auth/user/login", json={"email": "pat@gmail.com", "password": USER_PW}).status_code == 200
    assert ctx.repo.list_users("pat@", None, 1, 10)["total"] == 1


def test_tampered_or_forged_link_token_rejected(gapp):
    app, ctx = gapp
    with TestClient(app) as c:
        forged = jwt.encode({"typ": "google_link", "uid": "usr_x", "sub": "g", "email": "a@b.c", "portal": "user",
                             "exp": int(time.time()) + 60}, "not-the-server-secret-" + "y" * 20, algorithm="HS256")
        assert c.post("/api/auth/google/link", json={"link_token": forged, "password": "x"}).status_code == 401


def test_admin_links_google_and_signs_in_keeping_role(gapp):
    app, ctx = gapp
    admin = ctx.repo.get_user_by_email("admin@example.org")
    with TestClient(app) as c:
        r = g(c, token(sub="g-admin", email="admin@example.org"), "admin")
        assert r.status_code == 409
        lt = r.json()["error"]["message"]["link_token"]
        r = c.post("/api/auth/google/link", json={"link_token": lt, "password": ADMIN_PW})
        assert r.status_code == 200 and r.json()["user"]["role"] == "ADMIN" and r.json()["redirect"] == "/admin/dashboard"
        assert g(c, token(sub="g-admin", email="admin@example.org"), "admin").json()["user"]["id"] == admin["id"]
        # the admin's Google account cannot enter the user portal
        r = g(c, token(sub="g-admin", email="admin@example.org"), "user")
        assert r.status_code == 403
    assert ctx.repo.get_user(admin["id"])["role"] == "ADMIN"


def test_deactivated_account_blocked(gapp):
    app, ctx = gapp
    with TestClient(app) as c:
        uid = g(c, token()).json()["user"]["id"]
    ctx.repo.update_user(uid, is_active=False)
    with TestClient(app) as c:
        assert g(c, token()).status_code == 403


def test_connect_and_disconnect_from_account(gapp, user_client):
    app, ctx = gapp
    r = user_client.post("/api/auth/google/connect", json={"credential": token(sub="g-uma", email="uma.personal@gmail.com")})
    assert r.status_code == 200 and r.json()["user"]["google_email"] == "uma.personal@gmail.com"
    with TestClient(app) as c:   # Google now signs in to the same account
        assert g(c, token(sub="g-uma", email="uma.personal@gmail.com")).json()["user"]["email"] == "user@example.org"
    r = user_client.post("/api/auth/google/disconnect")
    assert r.status_code == 200 and r.json()["user"]["auth_methods"] == ["password"]


def test_google_only_account_cannot_disconnect_or_change_password(gapp):
    app, _ = gapp
    with TestClient(app) as c:
        body = g(c, token()).json()
        c.headers["x-visim-csrf"] = body["csrf_token"]
        assert c.post("/api/auth/google/disconnect").status_code == 400
        assert c.post("/api/auth/change-password", json={"current_password": "x", "new_password": "NewPass12345"}).status_code == 400


def test_audit_never_contains_tokens(gapp):
    app, ctx = gapp
    tok = token()
    with TestClient(app) as c:
        g(c, tok)
        g(c, token(exp_in=-3600))
    rows = ctx.repo._q("SELECT * FROM audit_logs") if hasattr(ctx.repo, "_q") else []
    blob = repr(rows)
    assert tok[:40] not in blob and tok.split(".")[1][:30] not in blob
    assert "auth.user_login" in blob and "expired" in blob
