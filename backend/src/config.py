"""Application configuration loaded from environment variables.

No secret has a default value that would be usable in production. In local mode a
missing JWT secret is replaced with a random per-process secret (sessions then do
not survive a restart) and a warning is logged.
"""
from __future__ import annotations

import logging
import os
import secrets
from dataclasses import dataclass, field
from pathlib import Path

log = logging.getLogger("visim.config")

BACKEND_ROOT = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND_ROOT.parent


def _bool(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Settings:
    mode: str  # "local" | "aws"
    jwt_secret: str
    jwt_secret_is_ephemeral: bool
    jwt_ttl_minutes: int
    cookie_secure: bool
    cookie_name: str
    cookie_samesite: str
    cors_origins: list[str]
    data_dir: Path
    sqlite_path: Path
    scenarios_dir: Path
    # AWS (only read in aws mode)
    aws_region: str | None
    dynamodb_table: str | None
    s3_bucket: str | None
    worker_function_name: str | None
    log_group_name: str | None
    extra: dict = field(default_factory=dict)
    # Google Identity Services: OAuth 2.0 *web* client ID(s). Public values, not secrets.
    google_client_ids: tuple[str, ...] = ()

    @property
    def is_aws(self) -> bool:
        return self.mode == "aws"


def load_settings() -> Settings:
    mode = os.getenv("VISIM_MODE", "local").strip().lower()
    if mode not in {"local", "aws"}:
        raise ValueError(f"VISIM_MODE must be 'local' or 'aws', got {mode!r}")

    secret = os.getenv("VISIM_JWT_SECRET", "")
    ephemeral = False
    if len(secret) < 32:
        if mode == "aws":
            raise RuntimeError("VISIM_JWT_SECRET (>=32 chars) is required in aws mode")
        secret = secrets.token_urlsafe(48)
        ephemeral = True
        log.warning("VISIM_JWT_SECRET not set: using an ephemeral secret (sessions reset on restart)")

    samesite = os.getenv("VISIM_COOKIE_SAMESITE", "lax").lower()
    if samesite not in {"lax", "strict", "none"}:
        raise ValueError("VISIM_COOKIE_SAMESITE must be lax, strict or none")
    if samesite == "none" and not _bool("VISIM_COOKIE_SECURE", mode == "aws"):
        raise ValueError("VISIM_COOKIE_SAMESITE=none requires VISIM_COOKIE_SECURE=true")

    data_dir = Path(os.getenv("VISIM_DATA_DIR", str(BACKEND_ROOT / "var")))
    origins = [o.strip() for o in os.getenv("VISIM_CORS_ORIGINS", "http://localhost:5173").split(",") if o.strip()]
    return Settings(
        mode=mode,
        jwt_secret=secret,
        jwt_secret_is_ephemeral=ephemeral,
        jwt_ttl_minutes=int(os.getenv("VISIM_JWT_TTL_MINUTES", "480")),
        cookie_secure=_bool("VISIM_COOKIE_SECURE", mode == "aws"),
        cookie_name="visim_session",
        cookie_samesite=samesite,
        cors_origins=origins,
        data_dir=data_dir,
        sqlite_path=Path(os.getenv("VISIM_SQLITE_PATH", str(data_dir / "visibilitysim.db"))),
        scenarios_dir=Path(os.getenv("VISIM_SCENARIOS_DIR", str(REPO_ROOT / "data" / "scenarios"))),
        aws_region=os.getenv("AWS_REGION"),
        dynamodb_table=os.getenv("VISIM_DYNAMODB_TABLE"),
        s3_bucket=os.getenv("VISIM_S3_BUCKET"),
        worker_function_name=os.getenv("VISIM_WORKER_FUNCTION"),
        log_group_name=os.getenv("VISIM_LOG_GROUP"),
        google_client_ids=tuple(c.strip() for c in os.getenv("VISIM_GOOGLE_CLIENT_ID", "").split(",") if c.strip())
    )
