"""Authentication / authorisation dependencies. Identity always comes from the verified token."""
from __future__ import annotations

import secrets

import jwt
from fastapi import Depends, HTTPException, Request, Response, status

from ..auth.security import create_token, decode_token
from ..services.context import AppContext

CSRF_COOKIE = "visim_csrf"
CSRF_HEADER = "x-visim-csrf"


def ctx_dep(request: Request) -> AppContext:
    return request.app.state.ctx


def client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def set_session(response: Response, ctx: AppContext, user: dict) -> str:
    """Sets the HttpOnly session cookie plus a CSRF cookie; returns the CSRF token.

    The CSRF token is also returned in the response body (and by /api/auth/me) so an SPA
    served from a different origin than the API can hold it in memory and echo it in
    the x-visim-csrf header (double-submit check).
    """
    s = ctx.settings
    token = create_token(s.jwt_secret, user["id"], user["token_version"], s.jwt_ttl_minutes)
    csrf = secrets.token_urlsafe(24)
    for name, value, http_only in ((s.cookie_name, token, True), (CSRF_COOKIE, csrf, False)):
        response.set_cookie(name, value, httponly=http_only, secure=s.cookie_secure, samesite=s.cookie_samesite,
                            max_age=s.jwt_ttl_minutes * 60, path="/")
    return csrf


def clear_session(response: Response, ctx: AppContext) -> None:
    response.delete_cookie(ctx.settings.cookie_name, path="/")
    response.delete_cookie(CSRF_COOKIE, path="/")


def current_user(request: Request, ctx: AppContext = Depends(ctx_dep)) -> dict:
    token, via_cookie = None, False
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        token = auth[7:].strip()
    elif ctx.settings.cookie_name in request.cookies:
        token, via_cookie = request.cookies[ctx.settings.cookie_name], True
    if not token:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "authentication required")
    try:
        claims = decode_token(ctx.settings.jwt_secret, token)
    except jwt.PyJWTError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid or expired session") from None
    user = ctx.repo.get_user(claims["sub"])
    if user is None or not user["is_active"] or user["token_version"] != claims.get("tv"):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "session no longer valid")
    if via_cookie and request.method not in {"GET", "HEAD", "OPTIONS"}:
        c = request.cookies.get(CSRF_COOKIE)
        if not c or not secrets.compare_digest(c, request.headers.get(CSRF_HEADER, "")):
            raise HTTPException(status.HTTP_403_FORBIDDEN, "CSRF token missing or invalid")
    return user


def require_user_role(user: dict = Depends(current_user)) -> dict:
    if user["role"] != "USER":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "user panel endpoints require a USER account")
    return user


def require_admin(user: dict = Depends(current_user)) -> dict:
    if user["role"] != "ADMIN":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "administrator role required")
    return user


def public_user(u: dict) -> dict:
    out = {k: u.get(k) for k in ("id", "email", "name", "role", "is_active", "created_at", "last_login_at")}
    password = u.get("password_set", True) is not False and bool(u.get("password_hash"))
    out["auth_methods"] = [m for m, on in (("password", password), ("google", bool(u.get("google_sub")))) if on]
    out["google_email"] = u.get("google_email") if u.get("google_sub") else None
    return out


def paging(page: int = 1, page_size: int = 25) -> tuple[int, int]:
    if page < 1 or not 1 <= page_size <= 200:
        raise HTTPException(422, "page >= 1 and 1 <= page_size <= 200")
    return page, page_size
