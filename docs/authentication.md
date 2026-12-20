# Authentication and authorisation

```mermaid
flowchart TD
  R[POST /api/auth/register] -->|extra fields rejected; role is always USER| U[(users)]
  UL[POST /api/auth/user/login] -->|password ok AND role == USER| C
  AL[POST /api/auth/admin/login] -->|password ok AND role == ADMIN| C
  G[POST /api/auth/google] -->|Google ID token verified on the server<br/>+ account rules below| C
  C[Set-Cookie visim_session HttpOnly JWT<br/>+ visim_csrf; csrf_token in body]
  C --> Q{every request}
  Q -->|JWT valid · user exists · active · token_version matches| ROLE{route role}
  ROLE -->|/api/admin/* → ADMIN| OK[handler]
  ROLE -->|/api/user/* → USER| OK
  ROLE -->|wrong role| F[403]
```

* **Passwords:** Argon2id (`argon2-cffi`), never stored or logged in plain text. Minimum 10
  characters with mixed case and a digit. Unknown emails are verified against a dummy hash so
  timing does not reveal which emails exist.
* **Sessions:** HS256 JWT in an `HttpOnly` cookie (`SameSite=Lax` locally, `None; Secure` when the
  SPA and API are on different origins). The token carries only `sub` and a per-user
  `token_version`; the role is re-read from the database on every request, so a client can never
  assert its own role or user ID.
* **Revocation:** logout, password change, deactivation and role change increment `token_version`,
  invalidating every existing token for that user.
* **CSRF:** double-submit token. Unsafe requests authenticated by cookie must echo the token in
  `x-visim-csrf`.
* **Rate limiting:** 8 login attempts / 5 min per IP+email, 5 registrations / 10 min per IP, preview
  30/min per IP (in-process); API Gateway throttling in AWS.
* **Separate portals:** the user login refuses ADMIN accounts and the admin login refuses USER
  accounts; the frontend guards (`RequireRole`) only mirror `/api/auth/me`.
* **Privilege escalation:** public registration forbids extra fields (`role` → 422); only admins can
  change roles; the server refuses to demote or deactivate the final active administrator.
* **Ownership:** users see only their own simulations and private scenarios (other users' IDs return
  404). Admins can inspect everything; admin deletion of another user's simulation needs
  `confirm=true` and is audited.
* **Audit log:** logins (success / failure / rate-limited), registration, logout, password change,
  profile update, scenario CRUD and publication, simulation submit / optimise / delete / cancel,
  status and role changes, configuration changes. No passwords, tokens or secrets are logged.

## Google sign-in (Google Identity Services)

Both login pages offer **Continue with Google**, rendered by Google's own Identity Services
script (`accounts.google.com/gsi/client`), so the account picker and consent screen are Google's
own. No Gmail API is used and nothing needs billing.

**Flow.** Google returns a signed **ID token** to the page. The page sends only that token
(and which portal, `user` or `admin`) to `POST /api/auth/google`. The backend
(`src/auth/google.py`) verifies it with Google's official `google-auth` library:

* RS256 signature against Google's published keys;
* audience equals `VISIM_GOOGLE_CLIENT_ID`;
* the token has not expired (10 s clock tolerance);
* issuer is `accounts.google.com`;
* `email_verified` is true.

Any email, name, role or user ID sent separately by the browser is rejected: the request schema
forbids extra fields. After verification, the **normal VisibilitySim session** is created (the same
HttpOnly JWT cookie, CSRF token, token_version revocation and audit log as password logins).

**Account rules**

| Situation | Result |
|---|---|
| Google account already linked (matched by Google's stable `sub`, not by email) | Signs in to that account. |
| New Google account on the **user** page | A new **USER** account (Google only; no password). |
| New Google account on the **admin** page | **Refused:** "This Google account is not authorized for administrator access." Nothing is created. |
| Linked account is a USER, used on the admin page | Refused with the same message. |
| Linked account is an ADMIN, used on the user page | Refused: administrators use the Admin login. |
| A password account already exists with the same **verified** email, not linked yet | **No silent merge.** The server returns `409 link_required` with a 10-minute signed link token. The page asks for that account's current password once; `POST /api/auth/google/link` checks it (rate-limited) and then links. The role, trips, simulations and saved results are unchanged, because only the Google ID fields are added. |
| Same email, but already linked to a different Google account | Refused (409). |
| Deactivated account | Refused (403). |

Public Google sign-in therefore **never creates or promotes an administrator**. An administrator can
use Google only after linking it to their existing ADMIN account by proving the account password, or
from *Admin profile → Sign-in methods* while signed in. Signed-in users can connect or disconnect
Google in **My Account** (`/api/auth/google/connect`, `/api/auth/google/disconnect`; session + CSRF
required). Google-only accounts cannot disconnect Google or use password change, so they can't
lock themselves out. Audit events: `auth.user_login` / `auth.admin_login` with
`details.method = "google"`, `user.register`, `auth.google_link`, `auth.google_unlink`, and failures
with a reason such as `expired`, `wrong_audience` or `not_admin`. Tokens are never logged.

### Setting it up in Google Cloud Console (free)

1. Go to <https://console.cloud.google.com/>, then create or choose a project.
2. Open **Google Auth Platform → Branding** (older consoles call this the *OAuth consent screen*).
   Set the app name, a support email and the developer contact. The audience is *External*. While
   the app is in *Testing*, add your test users' Google addresses.
3. Go to **Clients → Create client**. Choose application type **Web application**.
4. **Authorized JavaScript origins:** add every origin that serves the frontend, for example
   * `http://localhost:8000` (the single-process local setup)
   * `http://localhost` (Google recommends adding it next to the port form for local testing)
   * `http://localhost:5173` (Vite dev server)
   * your deployed frontend URL, such as `https://visibilitysim.example.com`

   **Authorized redirect URIs:** none are needed. VisibilitySim uses the popup / JavaScript-callback
   flow, not a redirect.
5. Copy the **Client ID** (`…apps.googleusercontent.com`). It is a public identifier, not a
   secret. **No client secret is used. Do not put one in any file.**
6. Configure it:
   * backend: `export VISIM_GOOGLE_CLIENT_ID=<client id>` (comma-separate several IDs if needed);
   * frontend: nothing else is required, because the page reads the ID from `GET /api/auth/providers`.
     If you host the SPA separately, you can also set `VITE_GOOGLE_CLIENT_ID` in
     `frontend/.env.local` and rebuild.
   * AWS: `sam deploy --parameter-overrides GoogleClientId=<client id>`.
7. Restart the backend. The login pages now show Google's button. **Admin → Data Sources** shows
   whether it is configured and when the last verified Google sign-in happened.

If the button says "couldn't load", the browser could not reach `accounts.google.com`. If Google
shows *origin_mismatch*, the page's origin is missing from step 4.

## Demo accounts

```bash
export VISIM_DEMO_USER_EMAIL=demo.user@example.org   VISIM_DEMO_USER_PASSWORD='<your choice>'
export VISIM_DEMO_ADMIN_EMAIL=demo.admin@example.org VISIM_DEMO_ADMIN_PASSWORD='<your choice>'
python scripts/seed_demo.py          # --reset to overwrite
```
