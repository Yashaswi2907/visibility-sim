# Feature inventory (audit of 20 Dec 2026)

Statuses: **Working** (verified by tests and/or the browser walkthrough) · **Fixed** (was wrong,
corrected here) · **Added** (was missing) · **Re-exposed** (worked but was badly placed in the UI).
"Verified" means run here; live third-party calls could not be made from the build sandbox (see
README → Tests).

| Area | Feature | Status | Notes / where |
|---|---|---|---|
| Auth | Email + password login, registration, Argon2id, HttpOnly JWT, CSRF, rate limits, token_version revocation, RBAC, audit | Working | `backend/tests/test_api.py` |
| Auth | Google sign-in for user and admin portals | **Added** | `POST /api/auth/google`, server-side `google-auth` verification, password-confirmed linking, admin never auto-granted. 18 backend + 5 frontend tests |
| Auth | Sign-in methods in My Account / Admin profile (connect / disconnect Google) | **Added** | `SignInMethods` |
| Auth | Password visibility toggle, loading and error states on all login forms | **Added** | `AuthPages.tsx` |
| UI | Typed text in start/destination fields was white on white | **Fixed** | Inputs inherited `text-white` from the dark hero. Now explicit `.field` / `.field-dark` variants (text, caret, placeholder, autofill, selection, options); browser-verified on desktop and mobile |
| UI | Suggestion dropdown text inherited white | **Fixed** | Explicit colours in `PlaceInput` |
| UI | Dark admin selects/inputs, light modals inside the dark console | **Fixed** | `data-theme` + `field-auto` |
| UI | Map legend covered the zoom buttons | **Fixed** | `RouteResults` |
| UI | Readouts truncated emails/dates and used monospace for everything | **Fixed** | `Readout` |
| UI | Visual identity (fonts, labels, action colour, home layout, login illustration) | **Reworked** | Bricolage Grotesque + Public Sans; sentence-case labels; solid action colour with 4.4:1 contrast; asymmetric light home |
| Route finder | Real alternatives (OSRM), segmentation, weather at arrival time, fog → visibility → risk, ranking, explanation, progress, cancel, PDF/CSV/JSON, save trip, recheck | Working | `tests/test_routes.py`, browser walkthrough |
| Route finder | Critical-risk distance and lowest visibility on comparison cards | **Added** | Previously only in details |
| Route finder | Missing weather values shown as "null" | **Fixed** | Shown as "Unavailable" |
| Data labels | One vocabulary: Real data · Forecast · Historical · Modelled · Assumed · Synthetic | **Fixed** | `DataTag`; used in the segment panel, place checks and landing |
| Admin | Data Sources: live checks for Open-Meteo forecast / **archive** / elevation, Overpass, Nominatim, OSRM, Photon; browser check for Google Maps; Google sign-in configuration and last verified sign-in | Working / **Added** (archive, Google sign-in) | `AdminRealWorld` |
| Admin | Geographic usage counted route analyses as "synthetic runs" | **Fixed** | Now separate: route analyses / place checks / synthetic |
| Landing | "How it works" described the old scenario flow | **Fixed** | Rewritten for the route pipeline, plus a labelled example result and a data-transparency list |
| Landing | AWS showcase walkthrough referred to "Check road conditions" | **Fixed** | Now the route search; same job pipeline |
| Place check | Region, roads, weather (forecast / historical), fog, visibility, risk, 2D/3D, report | Working | `tests/test_realworld.py`, `test_simple_flow.py` |
| Simulation lab | Scenarios (Moving fog front, Clear to fog, Mountain winter, Dense winter fog), editing, history, playback, exports | Working | A synthetic run completed with MILP during the walkthrough |
| Optimisation | Baseline, Greedy, MILP (HiGHS), budget, capacity, residual risk | Working | `tests/test_optimizer.py` |
| 3D twin | Road network, fog particles, risk colours, markers, camera, timeline, playback | Working | Driven by backend output; route 3D uses `/api/routes/{id}/route/{k}` |
| AWS | Lambda, API Gateway, DynamoDB, S3, CloudWatch, SAM; local mode without AWS | Working (local), template unchanged except the `GoogleClientId` parameter | `tests/test_aws_storage.py` (moto); live deployment not run here |

## Update (20 Dec 2026, evening): winter redesign

| Area | Feature | Status | Notes |
|---|---|---|---|
| Route finder | Real 3D map of routes | **Added** | MapLibre with Terrain Tiles on AWS Open Data and OSM streets; tilt, rotate, terrain toggle, fly-along camera, segment click. The old "3D view" is now named "Fog simulation". |
| 3D twin | Long routes rendered empty | **Fixed** | Adaptive scene scale (see `scene3d/geometry.ts`) |
| Design | Approved winter palette, frosted navigation, topographic textures, cobalt actions | **Reworked** | Tokens in `styles/index.css`; the admin uses the same tokens through `.admin-light` |
| User portal | Overview · Find Safest Route · My Journeys · Saved Places · Profile | **Reworked** | My Journeys = history (search, filters) + saved journeys; old URLs redirect |
| User portal | Saved places (CRUD, one-tap use in search) | **Added** | `/api/places`, `Places.tsx`, chips in `RouteForm` |
| Auth | Forgot password | **Added (honest)** | No email service: the API says so; admins can issue a one-time temporary password |
| Auth | Terms acceptance at registration | **Added** | `accepted_terms` → `terms_accepted_at` |
| Admin | Eight sections | **Reworked** | Users, Activity, Road & Weather Data, Risk & Optimization, Model Settings, AWS & System Health, Audit Logs |
| Homepage | New hero, nav with active section, features, sample journey, AWS live status, technology, trust, about, footer, Terms/Privacy | **Reworked / Added** | |
