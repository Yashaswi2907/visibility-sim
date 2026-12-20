# VisibilitySim

**Winter roads. Smarter routes. Safer journeys.**
Find the route with the lowest estimated winter-related risk (fog, visibility, road conditions),
backed by a full winter road hazard simulation and safety-resource optimiser. Built for
WeMakeDevs AWS Winter Hacks (Dec 17–20, 2026) — *"Make winter easier for someone."*

![Landing page](docs/screenshots/60_landing.png)

## The problem

Winter fog forms, drifts and lifts unevenly across a road network. Road authorities can't cover
every road at once. They need to know which segments are dangerous now, which will become
dangerous later, and where limited warning signs, speed limits and patrols help most.

## Main feature: Find Your Safest Route

Enter a start and a destination, choose **Leave now** or a time, and press **Find safest route**.
VisibilitySim then:

1. gets the real route alternatives from OSRM (OpenStreetMap data);
2. splits each route into ~5 km sections;
3. fetches the weather along the routes for the time you would reach each section;
4. runs the fog → visibility → road-risk engine;
5. ranks the routes and explains why one is recommended, using only the differences in the numbers.

While it works you see a winter road scene, the real stages as the backend completes them, live
counts (routes, sections, weather points) and tips. Then you get:

* all routes on a real map, with the recommended one highlighted and sections coloured by risk or visibility;
* comparison cards, and a section panel (estimated visibility, fog, temperature, wind, why, trend);
* a **3D terrain map**: the real routes draped over real elevation (Terrain Tiles on AWS Open Data) with
  OpenStreetMap streets, tilt and rotate controls, and **Fly along** the route;
* a **fog simulation** view: the model's fog and risk animated over time on the route (a model view, not a map);
* "What should you do?" (at most 3 actions, each with *Why this matters*) and the sections to watch;
* Start in Google Maps, Save trip, a PDF report, CSV and JSON. Saved places (Home, Work…) fill the search with one tap.

Details, score formula and honesty rules: [docs/route_analysis.md](docs/route_analysis.md).

| Home page | Overview |
|---|---|
| ![](docs/screenshots/7_01_hero.png) | ![](docs/screenshots/7_04_overview.png) |
| **Results** | **My Journeys** |
| ![](docs/screenshots/7_07_results.png) | ![](docs/screenshots/7_10_journeys.png) |
| **Admin overview** | **Admin: Risk & Optimization** |
| ![](docs/screenshots/7_15_admin_overview.png) | ![](docs/screenshots/7_19_risk.png) |

## Design

The whole app uses one winter identity:

* **Colours:** Winter Sky `#BFDDF7`, Ice Mist `#EDF6FA`, Snow White `#F8FAFD`, Frost Blue `#A9C8E9`, Cobalt
  `#397BC4` (actions) and Midnight Navy `#102747` (text and dark sections), with Periwinkle, Snowlight and
  Coral as accents.
* **Risk colours:** green, amber, orange and red, used only for risk information.
* **Type and surfaces:** Bricolage Grotesque headings, Public Sans text with tabular numbers, frosted
  navigation, topographic contour textures and visibility-ring motifs.
* **Form fields:** explicit light and dark variants, so typed text, the caret and placeholders are always
  readable. This includes autofill and dropdowns.

## Two portals

**User Portal** (five sections): *Overview · Find Safest Route · My Journeys · Saved Places · Profile*.
* **My Journeys** has two tabs: History (every route comparison and road check, with search, type filters
  and PDF reports) and Saved journeys (journeys you re-check for a new departure time).
* **Saved Places** lets you add, rename, move and delete Home, Work and other places. Each can start or end
  a route search in one tap.
* **Check road conditions around one place** stays available from Overview and My Journeys.
* Old URLs (`/user/trips`, `/user/results` and others) redirect.

**Admin Portal** (eight sections): *Overview · Users · Route & Simulation Activity · Road & Weather Data ·
Risk & Optimization · Model Settings · AWS & System Health · Audit Logs*. Same winter theme, denser layout.
* **Users:** search, roles, activation and, new, **reset password**. This issues a one-time temporary
  password shown once to the admin; it is never logged.
* **Route & Simulation Activity:** all jobs, the route-analysis inspector, activity charts, scenarios and
  the synthetic simulation lab.
* **Road & Weather Data:** live provider checks, the Google Maps and Google sign-in status, the request
  log, the cache and the explorers.
* **Risk & Optimization:** Greedy/MILP runs (baseline vs optimised exposure), the 3D digital twin, and the
  risk, fog and optimizer models.
* **Model Settings:** every change is validated and audited.
* **AWS & System Health:** verified status and monitoring.
* **Audit Logs:** filterable; never contains passwords or tokens.

**Public home page:**
* the hero "Winter roads are unpredictable. Your route shouldn't be." with a daylight 3D demonstration scene;
* how it works, features, an interactive sample journey (labelled as illustrative), **Powered by AWS** with
  the live deployment status (AWS connected / Local mode / Partially configured), technology, trust and
  transparency, about, and a footer;
* Terms and Privacy pages.

**Sign-in:** email and password with a show/hide toggle, or Google. **Forgot password** is honest: the
server has no email service, so it says so and points to an administrator reset instead of claiming an
email was sent. Registration requires accepting the terms (stored with a timestamp).

These screenshots come from a walkthrough with recorded OSRM responses and test weather (the
sandbox has no internet and no Google Maps key), so the map is the labelled OpenStreetMap fallback
with its tiles blocked.

## Two modes

* **Real-world mode (primary).** Search a place, draw a region, and VisibilitySim loads the real road
  network from OpenStreetMap and real hourly weather from Open-Meteo (current + forecast, or a
  historical replay of any date since 1950). It then runs the fog, risk and optimisation engines on
  those roads. Results appear on a Google Maps basemap and in a 3D digital twin built from the real
  coordinates. Every value is labelled REAL DATA, FORECAST, HISTORICAL, MODELLED or ASSUMED. Fog,
  visibility and risk are always model outputs.
* **Synthetic laboratory.** Seeded synthetic networks and weather for controlled experiments,
  labelled **SYNTHETIC SIMULATION** (the original mode, described below).

| Real-world inputs (Connaught Place, New Delhi) | 3D digital twin, replay of 28 Dec 2025, 06:00 |
|---|---|
| ![](docs/screenshots/40_real_inputs.jpg) | ![](docs/screenshots/40_real_3d.jpg) |

These two screenshots come from the browser walkthrough. Its backend served **recorded provider
responses** (real OSM roads and real Open-Meteo weather captured on 2026-12-19), because the build
sandbox had no direct internet access. Elevation in that run came from a synthetic test surface.
Google Maps shows its "not available" state because no key was configured there. See
[docs/data_sources.md](docs/data_sources.md) and [docs/google_maps_setup.md](docs/google_maps_setup.md).

## What the synthetic laboratory does

Pick a scenario and press **Start**. With no manual fog reports and no paid APIs, the system:

1. generates a seeded road graph (junctions, curved roads, terrain);
2. generates spatially correlated temperature, humidity and wind (AR(1) + Magnus dew point);
3. simulates fog formation, graph diffusion, wind advection and dissipation;
4. estimates visibility on every segment (Koschmieder's law);
5. scores modelled risk (0–100) and forecasts peak risk, time to high risk and hazard windows;
6. allocates a resource budget with **No Intervention**, **Greedy** and **MILP** (HiGHS);
7. shows all of it in an interactive 3D scene driven by the numerical output;
8. stores runs, histories and reports (JSON, CSV, PDF) per user.

| Simulation workspace | Optimisation center |
|---|---|
| ![](docs/screenshots/04_workspace_t4h.jpg) | ![](docs/screenshots/06_optimization.jpg) |
| **Hazard intelligence** | **Admin console** |
| ![](docs/screenshots/05_hazards.jpg) | ![](docs/screenshots/20_admin_dashboard.jpg) |

These screenshots come from real runs in the browser walkthrough described under Tests.

## Quick start — local mode (no AWS; real-world mode needs internet)

Requirements: Python 3.12+ and Node 20+.

```bash
# 1. backend
cd backend
python -m venv .venv && source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
export VISIM_JWT_SECRET=$(python -c "import secrets;print(secrets.token_urlsafe(48))")

# 2. demo accounts (choose your own passwords; nothing is hard-coded)
export VISIM_DEMO_USER_EMAIL=demo.user@example.org   VISIM_DEMO_USER_PASSWORD='ChooseOne2026'
export VISIM_DEMO_ADMIN_EMAIL=demo.admin@example.org VISIM_DEMO_ADMIN_PASSWORD='ChooseAnother2026'
python ../scripts/seed_demo.py

# 3. frontend (a pre-built copy is already in frontend/dist)
cd ../frontend && npm ci && npm run build

# 4. one process serves API + SPA
cd ../backend && uvicorn src.main:app --port 8000
# open http://localhost:8000   (API docs: http://localhost:8000/docs)
```

**Real-world mode:** the backend needs outbound internet (Nominatim, Overpass, Open-Meteo; all free,
no keys). Set `VISIM_CONTACT_EMAIL` to your email so providers can identify the app. For the 2D map,
put a free **Maps Demo Key** in `frontend/.env.local` as `VITE_GOOGLE_MAPS_API_KEY` and rebuild (see
[docs/google_maps_setup.md](docs/google_maps_setup.md)). Without a key, everything except the 2D map
still works.

For frontend development with hot reload, run `npm run dev` in `frontend/` (port 5173, proxies
`/api` to port 8000). With Docker: put `VISIM_JWT_SECRET=...` in `.env`, then
`docker compose up --build` (this compose file was written but not run here: no Docker daemon was
available).

**Google sign-in (optional, free):** create an OAuth *Web application* client in Google Cloud
Console, add `http://localhost:8000` (and `http://localhost`) as **Authorized JavaScript origins**
(no redirect URI is needed), then `export VISIM_GOOGLE_CLIENT_ID=<client id>` before starting the
backend. Step-by-step instructions and the account-linking rules are in
[docs/authentication.md](docs/authentication.md#google-sign-in-google-identity-services).

### Logins
* **User Portal:** `/user/login`, with email + password or **Continue with Google** (or register at
  `/user/register`; public sign-ups, including Google ones, are always USER).
* **Admin Portal:** `/admin/login`, with email + password or Google. Google works only for an
  account that is **already an administrator**, after it is linked by confirming the account
  password once. Google sign-in can never create or promote an administrator, and each portal
  rejects the other role's accounts.

## Application map

| Public | User Portal (`/user/*`) | Admin Portal (`/admin/*`) |
|---|---|---|
| Landing (hero, how it works, features, sample journey, AWS, technology, trust, about) · `/aws` · `/data-sources` · `/terms` · `/privacy` | `dashboard` Overview · `route` Find Safest Route · `journeys` My Journeys · `places` Saved Places · `profile` Profile · (`check`, `map`, `safety`: single-place check and its views) | `dashboard` · `users` · `simulations` · `data-sources` · `risk` · `model-settings` · `system` · `audit` · `profile` |

## Architecture

```mermaid
flowchart LR
  SPA[React SPA · R3F 3D] -->|REST + HttpOnly cookie + CSRF| API[FastAPI]
  API --> D{dispatcher}
  D -->|local| T[thread pool]
  D -->|aws| L[Worker Lambda]
  T & L --> E[engine → optimiser]
  E --> B[(files / S3)]
  API & T & L --> R[(SQLite / DynamoDB)]
```

More: [architecture](docs/architecture.md) · [mathematical model](docs/mathematical_model.md) ·
[optimisation model](docs/optimization_model.md) · [authentication](docs/authentication.md) ·
[API](docs/API.md) · [AWS deployment](docs/AWS_deployment.md) · [demo script](docs/demo_script.md) ·
[assumptions & limitations](docs/assumptions_and_limitations.md)

## Technology

**Frontend:** React 19, TypeScript, Vite, Tailwind CSS 4, Three.js, React Three Fiber, Drei,
Framer Motion, Recharts, Lucide, Zustand, React Router, self-hosted fonts (Manrope, Space Grotesk,
IBM Plex Mono).
**Backend:** Python 3.12, FastAPI, Pydantic, NumPy, SciPy (`scipy.optimize.milp`/HiGHS), NetworkX,
PyJWT, argon2-cffi, ReportLab.
**AWS:** API Gateway (HTTP API), Lambda (container images), DynamoDB, S3, CloudWatch, SAM.

## Scientific model (summary)

```
Formation   S = max(0, RH − RH₀)/(100 − RH₀) · exp(−|T − Td| / τ)
Fog         dF/dt = D Σ w(Fⱼ − Fᵢ) − upwind advection + a·S·(1 − F) − λF      F ∈ [0, 1]
Visibility  V = 3.912 / (β_clear + k_f·F)                                    20 km … 40 m
Risk        100 · (0.65 H_vis + 0.20 H_road + 0.15 H_geom)                   Low <25 ≤ Moderate <50 ≤ High <75 ≤ Critical
MILP        min Σ L·E·(1 − Σ eff·x) + c·cost + s·switches
            s.t. budget, per-period count, capacity, availability, compatibility, eff cap, min duration
```

Humidity is in percent everywhere. These are modelled estimates, not measurements; risk is not an
accident probability; recommendations deploy nothing physically.

## AWS

`infrastructure/template.yaml` deploys the API and worker as Lambda container images behind API
Gateway, with DynamoDB, S3, CloudWatch and least-privilege IAM. The UI shows **LOCAL MODE** or
**AWS MODE** from the server, and Service Health reports a service as up only when a live check
passes. `scripts/verify_aws.py` collects demo evidence: Lambda execution, the DynamoDB record, the S3
object and CloudWatch logs. Steps and cost controls are in [docs/AWS_deployment.md](docs/AWS_deployment.md).

> **Not yet done:** a real AWS deployment. No AWS account was available while building. The AWS
> code paths are tested against moto, and the template passes `cfn-lint`. Deploy with your account
> and run `verify_aws.py` before claiming AWS execution in the demo.

## Environment variables

See `.env.example`. Key ones: `VISIM_MODE` (`local`/`aws`), `VISIM_JWT_SECRET` (required in aws
mode), `VISIM_COOKIE_SECURE`, `VISIM_COOKIE_SAMESITE`, `VISIM_CORS_ORIGINS`, `VISIM_DATA_DIR`,
`VISIM_DEMO_*` (seeding only), the AWS resource names that SAM injects, and for real-world mode
`VISIM_CONTACT_EMAIL`, `VISIM_MAX_REGION_KM2`, `VISIM_NOMINATIM_URL`, `VISIM_OVERPASS_URLS`. For routes:
`VISIM_OSRM_URL` (default: the public OSRM demo server), `VISIM_PHOTON_URL` (place suggestions), and the
optional **server-side** `VISIM_GOOGLE_ROUTES_KEY` (Google Routes API is **billed**, so it is used only if you set
it, and it is never sent to the browser). Frontend
(`frontend/.env.local`): `VITE_GOOGLE_MAPS_API_KEY`, `VITE_API_BASE` (API origin when the SPA is hosted
separately).

## Tests (all were run)

| Suite | Command | Result |
|---|---|---|
| Backend: engine, optimiser, auth/RBAC, all APIs, exports, AWS storage via moto, real-world geodesy, regions, OSM graph, Open-Meteo parsing, provider fallbacks/rate limit/cache, real-world engine and API (on recorded real responses), simple check flow, plain summaries, trips, user PDF, platform status, admin model info | `cd backend && pytest` | **125 passed** (Python 3.13 and 3.12), incl. 18 Google sign-in tests that run the real `google-auth` verification on test-signed tokens (wrong audience, expired, unverified email, bad issuer, bad signature, admin refusal, password-confirmed linking, no duplicates, CSRF/logout, audit without tokens), and route finder on real recorded OSRM responses: ranking, a fog band flipping the recommendation, single-route note, unevaluated routes never recommended, API/PDF/CSV/trips |
| Frontend: the above plus map layers, Google Maps failure state, simple components, user navigation, AWS showcase | `cd frontend && npm test` | **45 passed** (incl. saved places, Google button flows with a stubbed Google script: sign-in, link step, admin refusal, not-configured; password visibility; route results, analysis progress, place suggestions, five-item user nav) |
| Type check + production build | `npm run build` | passes |
| Browser walkthrough (headless Chrome, real backend) | Demo A and B flows | completed with **0 console errors**; PDF downloaded; USER blocked from `/admin`, ADMIN from `/user` |
| Real-world browser walkthrough (headless Chrome, backend serving recorded provider responses) | search → region → OSM roads → historical weather → run → 3D/split → hazards → history → admin data page | completed with **0 page errors** |
| Redesign walkthrough (headless Chrome, recorded provider responses) | landing AWS section + /aws → user home → check road conditions → results → 3D → travel safety → explore map → trips → PDF download → mobile → all 15 admin sections, road retrieval, weight validation, 3D viewer, simulation lab | completed with **0 page errors** |

| Route-finder walkthrough (headless Chrome, recorded OSRM + test weather) | landing → login → Delhi → Shimla, chosen time → live progress → results → alternative → map section → 3D → PDF → save trip → saved results → mobile → all admin sections + old-URL redirect | completed with **0 page errors** |

| Input readability check (headless Chrome, desktop + mobile) | type into start/destination, open suggestions, select text | computed text `#172b3a`, caret `#172b3a`, background `#fff`, placeholder `#718096`, suggestion text `#172b3a` |
| Redesign walkthrough (as above, plus account sign-in methods, admin profile, data sources, a synthetic scenario run with MILP) | | completed with **0 page errors**; old SQLite database migrated in place |

**Not verified here:** live calls to OSRM, Photon, Nominatim, Overpass and Open-Meteo from the running app (the
sandbox blocks them; the responses were captured separately and replayed), Google Maps rendering
(no key was available), and a real Google sign-in. The sandbox cannot reach `accounts.google.com`;
the server-side verification is tested with the real library and test-signed tokens. Test these on
your machine first.

## Project structure

```
backend/   src/{api,auth,simulation,environment,risk,optimizer,storage,reports,services,schemas}, worker.py, main.py, tests/
frontend/  src/{app,components/{common,layout,scene3d,simulation,timeline},pages/{public,user,admin},services,store,hooks,types,utils,test}
infrastructure/  template.yaml, samconfig.toml
data/scenarios/  4 built-in scenarios
docs/      model, optimisation, API, auth, AWS, demo, limitations, screenshots, openapi.json
scripts/   seed_demo.py, run_local.py, generate_scenario.py, verify_aws.py
```

## Limitations and future scope

The fog model is reduced-order and smears fronts on coarse graphs. In real-world mode, weather comes
from roughly 9–11 km model grid cells, so small regions often share one weather series. Fog is
modelled, not observed. Risk
weights are not calibrated on crash data. DynamoDB admin listings use Scan. Future scope:
calibration against visibility-station data, calibrated risk weights, stochastic
(ensemble) runs, and frontend hosting on S3/CloudFront.

## Credits and disclosure

Open-source libraries listed above (MIT/BSD/Apache/OFL licences). No paid APIs or assets.
Road data © OpenStreetMap contributors (ODbL). Weather data by Open-Meteo.com (CC BY 4.0).
Basemap: Google Maps. Details in [docs/data_sources.md](docs/data_sources.md).
3D geometry is procedural. **AI coding tools:** this project was written with Claude (Anthropic).
