from __future__ import annotations

import time

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from ..auth.security import hash_password, validate_password_strength, verify_password
from ..schemas.api import ChangePasswordIn, LoginIn, RegisterIn
from ..services.context import AppContext
from ..storage.base import now_iso
from .deps import CSRF_COOKIE, clear_session, client_ip, ctx_dep, current_user, public_user, set_session

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/register", status_code=201)
def register(body: RegisterIn, request: Request, response: Response, ctx: AppContext = Depends(ctx_dep)):
    if not ctx.limiter.hit(f"register:{client_ip(request)}", 5, 600):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "too many registrations, try later")
    try:
        validate_password_strength(body.password)
    except ValueError as e:
        raise HTTPException(422, str(e)) from None
    try:
        user = ctx.repo.create_user(body.email, body.name.strip(), hash_password(body.password), "USER")
    except ValueError:
        raise HTTPException(status.HTTP_409_CONFLICT, "email already registered") from None
    if body.accepted_terms:
        user = ctx.repo.update_user(user["id"], terms_accepted_at=now_iso())
    ctx.audit(user["email"], "user.register", user["id"])
    csrf = set_session(response, ctx, user)
    return {"user": public_user(user), "csrf_token": csrf}


def _login(body: LoginIn, request: Request, response: Response, ctx: AppContext, role: str):
    key = f"login:{client_ip(request)}:{body.email.lower()}"
    if not ctx.limiter.hit(key, 8, 300):
        ctx.audit(body.email.lower(), f"auth.{role.lower()}_login", None, "rate_limited")
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "too many login attempts, try again in a few minutes")
    user = ctx.repo.get_user_by_email(body.email)
    ok = verify_password(user["password_hash"] if user else None, body.password)
    if not ok or user is None:
        ctx.audit(body.email.lower(), f"auth.{role.lower()}_login", None, "failure", {"reason": "bad_credentials"})
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid email or password")
    if not user["is_active"]:
        ctx.audit(user["email"], f"auth.{role.lower()}_login", user["id"], "failure", {"reason": "inactive"})
        raise HTTPException(status.HTTP_403_FORBIDDEN, "account is deactivated")
    if user["role"] != role:
        ctx.audit(user["email"], f"auth.{role.lower()}_login", user["id"], "failure", {"reason": "wrong_portal"})
        hint = "administrator accounts must use the Admin login" if user["role"] == "ADMIN" else "this account is not an administrator"
        raise HTTPException(status.HTTP_403_FORBIDDEN, hint)
    user = ctx.repo.update_user(user["id"], last_login_at=now_iso())
    ctx.audit(user["email"], f"auth.{role.lower()}_login", user["id"])
    csrf = set_session(response, ctx, user)
    return {"user": public_user(user), "csrf_token": csrf, "redirect": "/admin/dashboard" if role == "ADMIN" else "/user/dashboard"}


@router.post("/user/login")
def user_login(body: LoginIn, request: Request, response: Response, ctx: AppContext = Depends(ctx_dep)):
    return _login(body, request, response, ctx, "USER")


@router.post("/admin/login")
def admin_login(body: LoginIn, request: Request, response: Response, ctx: AppContext = Depends(ctx_dep)):
    return _login(body, request, response, ctx, "ADMIN")


@router.post("/logout")
def logout(response: Response, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    ctx.repo.update_user(user["id"], token_version=user["token_version"] + 1)  # revokes every issued token
    ctx.audit(user["email"], "auth.logout", user["id"])
    clear_session(response, ctx)
    return {"ok": True}


@router.get("/me")
def me(request: Request, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    return {"user": public_user(user), "mode": ctx.settings.mode.upper(), "csrf_token": request.cookies.get(CSRF_COOKIE)}


@router.post("/change-password")
def change_password(body: ChangePasswordIn, response: Response, user: dict = Depends(current_user),
                    ctx: AppContext = Depends(ctx_dep)):
    if user.get("password_set") is False:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "this account signs in with Google and has no password")
    if not verify_password(user["password_hash"], body.current_password):
        ctx.audit(user["email"], "auth.change_password", user["id"], "failure")
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "current password is incorrect")
    try:
        validate_password_strength(body.new_password)
    except ValueError as e:
        raise HTTPException(422, str(e)) from None
    user = ctx.repo.update_user(user["id"], password_hash=hash_password(body.new_password),
                                token_version=user["token_version"] + 1)
    ctx.audit(user["email"], "auth.change_password", user["id"])
    return {"ok": True, "csrf_token": set_session(response, ctx, user)}


# ------------------------------------------------------------------ Google sign-in
# Rules (see docs/authentication.md):
#  * identity comes only from a Google ID token verified on the server;
#  * an account is found by its linked Google ID first, then by *verified* email;
#  * an existing account that is not linked yet is linked only after its VisibilitySim
#    password is confirmed (no silent merging);
#  * new Google accounts are always USER; the admin page never creates or promotes anyone;
#  * the role is read from our database, never from the request.
import jwt as _jwt  # noqa: E402

from ..auth import google as g  # noqa: E402
from ..schemas.api import ForgotPasswordIn, GoogleAuthIn, GoogleConnectIn, GoogleLinkIn  # noqa: E402

ADMIN_DENIED = "This Google account is not authorized for administrator access."
LINK_TTL_S = 600
_REASONS = {
    "google_not_configured": (503, "Google sign-in is not configured on this server."),
    "verification_unavailable": (503, "Google sign-in could not be verified right now. Please try again."),
    "email_not_verified": (401, "This Google account's email address is not verified."),
}


def _verify(ctx: AppContext, credential: str, action: str):
    try:
        return g.verify_id_token(credential, ctx.settings.google_client_ids)
    except g.GoogleTokenError as e:
        ctx.audit("anonymous", action, None, "failure", {"reason": e.reason})
        code, msg = _REASONS.get(e.reason, (401, "Google sign-in failed. Please try again."))
        raise HTTPException(code, msg) from None


def _session_for(user: dict, portal: str, request: Request, response: Response, ctx: AppContext, method: str):
    action = f"auth.{portal}_login"
    if not user["is_active"]:
        ctx.audit(user["email"], action, user["id"], "failure", {"reason": "inactive", "method": method})
        raise HTTPException(status.HTTP_403_FORBIDDEN, "account is deactivated")
    role = "ADMIN" if portal == "admin" else "USER"
    if user["role"] != role:
        ctx.audit(user["email"], action, user["id"], "failure", {"reason": "wrong_portal", "method": method})
        if portal == "admin":
            raise HTTPException(status.HTTP_403_FORBIDDEN, ADMIN_DENIED)
        raise HTTPException(status.HTTP_403_FORBIDDEN, "administrator accounts must use the Admin login")
    user = ctx.repo.update_user(user["id"], last_login_at=now_iso())
    ctx.audit(user["email"], action, user["id"], "success", {"method": method})
    csrf = set_session(response, ctx, user)
    return {"user": public_user(user), "csrf_token": csrf, "redirect": "/admin/dashboard" if role == "ADMIN" else "/user/dashboard"}


@router.get("/providers")
def providers(ctx: AppContext = Depends(ctx_dep)):
    """Public sign-in options. The OAuth client ID is public by design (it is in every login page)."""
    ids = ctx.settings.google_client_ids
    return {"google": {"enabled": bool(ids), "client_id": ids[0] if ids else None}}


@router.post("/google")
def google_login(body: GoogleAuthIn, request: Request, response: Response, ctx: AppContext = Depends(ctx_dep)):
    if not ctx.limiter.hit(f"google:{client_ip(request)}", 20, 300):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "too many sign-in attempts, try again in a few minutes")
    action = f"auth.{body.portal}_login"
    ident = _verify(ctx, body.credential, action)

    user = ctx.repo.get_user_by_google_sub(ident.sub)
    if user is None:
        existing = ctx.repo.get_user_by_email(ident.email)
        if existing is not None:
            if existing.get("google_sub"):     # same email, but linked to another Google account
                ctx.audit(existing["email"], action, existing["id"], "failure", {"reason": "linked_to_other_google", "method": "google"})
                raise HTTPException(status.HTTP_409_CONFLICT, "This email is already linked to a different Google account.")
            if body.portal == "admin" and existing["role"] != "ADMIN":
                ctx.audit(ident.email, action, None, "failure", {"reason": "not_admin", "method": "google"})
                raise HTTPException(status.HTTP_403_FORBIDDEN, ADMIN_DENIED)
            # Existing password account: prove ownership of it before linking.
            token = _jwt.encode({"typ": "google_link", "uid": existing["id"], "sub": ident.sub, "email": ident.email,
                                 "portal": body.portal, "exp": int(time.time()) + LINK_TTL_S},
                                ctx.settings.jwt_secret, algorithm="HS256")
            ctx.audit(existing["email"], "auth.google_link", existing["id"], "pending")
            raise HTTPException(status.HTTP_409_CONFLICT, {"code": "link_required", "link_token": token,
                                "email": existing["email"],
                                "message": "An account with this email already exists. Confirm its password once to connect Google."})
        if body.portal == "admin":
            ctx.audit(ident.email, action, None, "failure", {"reason": "not_admin", "method": "google"})
            raise HTTPException(status.HTTP_403_FORBIDDEN, ADMIN_DENIED)
        if not ctx.limiter.hit(f"register:{client_ip(request)}", 5, 600):
            raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "too many registrations, try later")
        user = ctx.repo.create_user(ident.email, ident.name, "", "USER")      # public sign-up is always USER
        user = ctx.repo.update_user(user["id"], password_set=False, google_sub=ident.sub, google_email=ident.email,
                                    google_linked_at=now_iso())
        ctx.audit(user["email"], "user.register", user["id"], "success", {"method": "google"})
    return _session_for(user, body.portal, request, response, ctx, "google")


@router.post("/google/link")
def google_link(body: GoogleLinkIn, request: Request, response: Response, ctx: AppContext = Depends(ctx_dep)):
    try:
        claims = _jwt.decode(body.link_token, ctx.settings.jwt_secret, algorithms=["HS256"])
        if claims.get("typ") != "google_link":
            raise _jwt.InvalidTokenError("typ")
    except _jwt.ExpiredSignatureError:
        raise HTTPException(401, "The link request expired. Sign in with Google again.") from None
    except _jwt.InvalidTokenError:
        raise HTTPException(401, "Invalid link request. Sign in with Google again.") from None
    key = f"login:{client_ip(request)}:{claims['email']}"
    if not ctx.limiter.hit(key, 8, 300):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "too many attempts, try again in a few minutes")
    user = ctx.repo.get_user(claims["uid"])
    if user is None or not verify_password(user.get("password_hash"), body.password):
        ctx.audit(claims["email"], "auth.google_link", claims["uid"], "failure", {"reason": "bad_credentials"})
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid password")
    if user.get("google_sub") or ctx.repo.get_user_by_google_sub(claims["sub"]):
        raise HTTPException(status.HTTP_409_CONFLICT, "This Google account or VisibilitySim account is already linked.")
    user = ctx.repo.update_user(user["id"], google_sub=claims["sub"], google_email=claims["email"], google_linked_at=now_iso())
    ctx.audit(user["email"], "auth.google_link", user["id"])           # role is preserved: only identity fields change
    return _session_for(user, claims["portal"], request, response, ctx, "google")


@router.post("/google/connect")
def google_connect(body: GoogleConnectIn, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    """Signed-in users connect a Google account from My Account (session + CSRF required)."""
    ident = _verify(ctx, body.credential, "auth.google_link")
    other = ctx.repo.get_user_by_google_sub(ident.sub)
    if other is not None and other["id"] != user["id"]:
        raise HTTPException(status.HTTP_409_CONFLICT, "This Google account is already linked to another VisibilitySim account.")
    user = ctx.repo.update_user(user["id"], google_sub=ident.sub, google_email=ident.email, google_linked_at=now_iso())
    ctx.audit(user["email"], "auth.google_link", user["id"])
    return {"user": public_user(user)}


@router.post("/google/disconnect")
def google_disconnect(user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    if user.get("password_set") is False or not user.get("password_hash"):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Set a password before disconnecting Google, or you could not sign in.")
    user = ctx.repo.update_user(user["id"], google_sub=None, google_email=None, google_linked_at=None)
    ctx.audit(user["email"], "auth.google_unlink", user["id"])
    return {"user": public_user(user)}



# ------------------------------------------------------------------ password reset (honest)
@router.post("/forgot-password")
def forgot_password(body: ForgotPasswordIn, request: Request, ctx: AppContext = Depends(ctx_dep)):
    """No email service is configured in this project, so no email is sent and the API says so.
    The same answer is given for every address, so it does not reveal which accounts exist."""
    if not ctx.limiter.hit(f"forgot:{client_ip(request)}", 10, 600):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "too many requests, try later")
    ctx.audit(str(body.email).lower(), "auth.password_reset_requested", None, "info", {"delivery": "not_configured"})
    return {"email_delivery": False,
            "message": "Password reset by email is not available on this server because no email service is configured. "
                       "Ask an administrator to reset your password; if you signed up with Google, use Continue with Google."}
