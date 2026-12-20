#!/usr/bin/env python3
"""Create (or reset) the demo USER and demo ADMIN accounts.

Credentials are never stored in source code. Supply them through environment variables:

    VISIM_DEMO_USER_EMAIL     VISIM_DEMO_USER_PASSWORD
    VISIM_DEMO_ADMIN_EMAIL    VISIM_DEMO_ADMIN_PASSWORD

If a password variable is missing and a terminal is attached, you are prompted for it
(input hidden). Existing accounts are left untouched unless --reset is given.

Run from the repository root:  python scripts/seed_demo.py [--reset]
Works in local mode (SQLite) and aws mode (DynamoDB) using the same VISIM_* settings as the API.
"""
from __future__ import annotations

import argparse
import getpass
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from src.auth.security import hash_password, validate_password_strength  # noqa: E402
from src.config import load_settings  # noqa: E402
from src.services.context import build_context, seed_builtin_scenarios  # noqa: E402


def _cred(kind: str) -> tuple[str, str]:
    email = os.getenv(f"VISIM_DEMO_{kind}_EMAIL")
    pw = os.getenv(f"VISIM_DEMO_{kind}_PASSWORD")
    if not email:
        if not sys.stdin.isatty():
            sys.exit(f"VISIM_DEMO_{kind}_EMAIL is not set")
        email = input(f"Demo {kind.lower()} email: ").strip()
    if not pw:
        if not sys.stdin.isatty():
            sys.exit(f"VISIM_DEMO_{kind}_PASSWORD is not set")
        pw = getpass.getpass(f"Password for {email}: ")
    try:
        validate_password_strength(pw)
    except ValueError as e:
        sys.exit(f"{kind}: {e}")
    return email.lower(), pw


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--reset", action="store_true", help="reset password, role and active flag of existing accounts")
    args = ap.parse_args()

    ctx = build_context(load_settings())
    seed_builtin_scenarios(ctx)
    for kind, role, name in (("USER", "USER", "Demo User"), ("ADMIN", "ADMIN", "Demo Administrator")):
        email, pw = _cred(kind)
        existing = ctx.repo.get_user_by_email(email)
        if existing and not args.reset:
            print(f"{role:5s} {email}: already exists (use --reset to overwrite)")
            continue
        if existing:
            ctx.repo.update_user(existing["id"], password_hash=hash_password(pw), role=role, is_active=True,
                                 token_version=existing["token_version"] + 1)
            ctx.audit("seed_demo.py", "user.reset", existing["id"], details={"role": role})
            print(f"{role:5s} {email}: reset")
        else:
            u = ctx.repo.create_user(email, name, hash_password(pw), role)
            ctx.audit("seed_demo.py", "user.create", u["id"], details={"role": role})
            print(f"{role:5s} {email}: created")
    ctx.dispatcher.shutdown()


if __name__ == "__main__":
    main()
