import os
import tempfile

_tmp = tempfile.mkdtemp(prefix="visim-test-")
os.environ.setdefault("VISIM_DATA_DIR", _tmp)
os.environ.setdefault("VISIM_JWT_SECRET", "test-secret-" + "x" * 40)

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from src.auth.security import hash_password  # noqa: E402
from src.config import load_settings  # noqa: E402
from src.main import create_app  # noqa: E402
from src.services.context import build_context  # noqa: E402
from src.services.jobs import execute_job  # noqa: E402

ADMIN_PW = "AdminPass123"
USER_PW = "UserPass1234"


class InlineDispatcher:
    """Runs jobs synchronously so tests are deterministic."""
    name = "inline-test"

    def __init__(self):
        self.ctx = None
        self.hold = False
        self.held: list[str] = []

    def submit(self, sim_id):
        if self.hold:
            self.held.append(sim_id)
            return
        execute_job(self.ctx.repo, self.ctx.blobs, sim_id, "local")

    def shutdown(self):
        pass


@pytest.fixture()
def app_ctx(tmp_path, monkeypatch):
    monkeypatch.setenv("VISIM_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("VISIM_SQLITE_PATH", str(tmp_path / "t.db"))
    settings = load_settings()
    disp = InlineDispatcher()
    ctx = build_context(settings, dispatcher_override=disp)
    disp.ctx = ctx
    app = create_app(ctx=ctx)
    ctx.repo.create_user("admin@example.org", "Ada Admin", hash_password(ADMIN_PW), "ADMIN")
    return app, ctx


@pytest.fixture()
def client(app_ctx):
    with TestClient(app_ctx[0]) as c:
        yield c


def login(client, email, pw, portal="user"):
    r = client.post(f"/api/auth/{portal}/login", json={"email": email, "password": pw})
    return r


def bearer_client(app, email, pw, portal):
    c = TestClient(app)
    r = c.post(f"/api/auth/{portal}/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    csrf = c.cookies.get("visim_csrf")
    c.headers["x-visim-csrf"] = csrf
    return c


@pytest.fixture()
def user_client(app_ctx):
    app, ctx = app_ctx
    c = TestClient(app)
    r = c.post("/api/auth/register", json={"email": "user@example.org", "name": "Uma User", "password": USER_PW})
    assert r.status_code == 201, r.text
    c.headers["x-visim-csrf"] = c.cookies.get("visim_csrf")
    return c


@pytest.fixture()
def admin_client(app_ctx):
    return bearer_client(app_ctx[0], "admin@example.org", ADMIN_PW, "admin")
