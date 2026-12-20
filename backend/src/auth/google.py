"""Google Identity Services: server-side verification of Google ID tokens.

The browser obtains an ID token (a JWT signed by Google) from Google's own sign-in UI and
sends it here. Nothing else the browser says about the user (email, name, role, id) is
trusted. Verification uses Google's official `google-auth` library, which checks the RS256
signature against Google's published keys, the audience (our OAuth client ID) and the
expiry. Issuer and email verification are checked explicitly below.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable

ISSUERS = {"accounts.google.com", "https://accounts.google.com"}


class GoogleTokenError(ValueError):
    """The token is not a valid Google ID token for this application. `reason` is safe to log."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


@dataclass(frozen=True)
class GoogleIdentity:
    sub: str            # stable Google account ID; the key used for linking
    email: str
    name: str


def _library_verify(token: str, client_id: str) -> dict[str, Any]:
    from google.auth.transport import requests as g_requests
    from google.oauth2 import id_token
    return id_token.verify_oauth2_token(token, g_requests.Request(), client_id, clock_skew_in_seconds=10)


# Replaced in tests (no live Google account or network is needed there).
verify_with_google: Callable[[str, str], dict[str, Any]] = _library_verify


def verify_id_token(token: str, client_ids: tuple[str, ...]) -> GoogleIdentity:
    if not client_ids:
        raise GoogleTokenError("google_not_configured")
    claims: dict[str, Any] | None = None
    last = "invalid_token"
    for cid in client_ids:
        try:
            claims = verify_with_google(token, cid)
            break
        except Exception as e:
            from google.auth import exceptions as gx
            if isinstance(e, gx.TransportError):     # could not fetch Google's public keys
                raise GoogleTokenError("verification_unavailable") from None
            if not isinstance(e, (ValueError, gx.GoogleAuthError)):
                raise GoogleTokenError("verification_unavailable") from None
            msg = str(e).lower()   # bad signature / audience / expiry / issuer / malformed token
            last = ("wrong_audience" if "audience" in msg else "expired" if "expired" in msg or "too late" in msg
                    else "wrong_issuer" if "issuer" in msg else "invalid_token")
    if claims is None:
        raise GoogleTokenError(last)
    if claims.get("iss") not in ISSUERS:
        raise GoogleTokenError("wrong_issuer")
    if claims.get("aud") not in client_ids:
        raise GoogleTokenError("wrong_audience")
    if claims.get("email_verified") is not True or not claims.get("email") or not claims.get("sub"):
        raise GoogleTokenError("email_not_verified")
    email = str(claims["email"]).lower()
    name = (claims.get("name") or email.split("@")[0]).strip()[:80] or "Google user"
    return GoogleIdentity(sub=str(claims["sub"]), email=email, name=name)
