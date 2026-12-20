#!/usr/bin/env python3
"""Start the API in local mode (SQLite + filesystem, local thread-pool worker)."""
import os
import secrets
import subprocess
import sys
from pathlib import Path

backend = Path(__file__).resolve().parents[1] / "backend"
env = {**os.environ, "VISIM_MODE": "local"}
if len(env.get("VISIM_JWT_SECRET", "")) < 32:
    env["VISIM_JWT_SECRET"] = secrets.token_urlsafe(48)
    print("VISIM_JWT_SECRET not set: using a temporary secret (sessions end when the server stops)")
sys.exit(subprocess.call([sys.executable, "-m", "uvicorn", "src.main:app", "--reload", "--port",
                          env.get("PORT", "8000")], cwd=backend, env=env))
