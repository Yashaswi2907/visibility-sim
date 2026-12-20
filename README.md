# VisibilitySim

**Winter roads are unpredictable. Your route shouldn't be.**

VisibilitySim compares the real routes between two places and recommends the one with the **lowest
estimated winter-related risk** (fog, visibility and icy roads) for the time you will actually be on
the road. Behind it sits a full winter road hazard simulation and a safety-resource optimiser.

Built for **WeMakeDevs AWS Winter Hacks (Dec 17–20, 2026)**, *"Make winter easier for someone."*

**Live app (AWS):** https://dvj364d350.execute-api.us-east-1.amazonaws.com
(the first load can take 10–20 s while Lambda starts)

![Landing page](docs/screenshots/7_01_hero.png)

---

## The problem

In winter, dense fog, low visibility and icy roads cause some of the worst travel days, especially
across North India and the Himalayan foothills (for example Delhi → Shimla or Manali). Navigation
apps pick the *fastest* route, but the fastest route can run through a river valley full of fog at
5 AM. Travellers have no simple way to compare routes by winter risk for their departure time, and
road authorities can't cover every road at once.

## Main feature: Find Your Safest Route

Enter a start, a destination and a departure time (leave now, a future time, or a past date to
replay real weather). VisibilitySim then:

1. gets the **real route alternatives** from OSRM (OpenStreetMap data). It never invents routes;
2. splits each route into ~5 km sections;
3. fetches weather from **Open-Meteo** along each route **for the time you reach each section**;
4. runs the fog → visibility → road-risk engine;
5. ranks the routes and explains the recommendation using only real differences in the numbers.

You get:

* all routes on a real map, with the recommended one highlighted and sections coloured by risk;
* comparison cards (distance, time, risk score, high-risk distance, lowest estimated visibility);
* a section panel (visibility, fog, temperature, wind, why it is risky, trend);
* a **3D terrain map**: the routes draped over real elevation (Terrain Tiles on the **Registry of
  Open Data on AWS**) with a **Fly along** camera;
* a **fog simulation** view that animates the model's fog and risk over time;
* "What should you do?": at most three actions, each with *Why this matters*;
* Start in Google Maps, Save journey, PDF / CSV / JSON reports, and saved places (Home, Work…).

Every value is labelled **Real data**, **Forecast**, **Historical**, **Modelled** or **Assumed**.
VisibilitySim never claims a route is guaranteed safe, and modelled visibility is never presented as
a sensor measurement. Details: [docs/route_analysis.md](docs/route_analysis.md).

| Home page | Overview |
|---|---|
| ![](docs/screenshots/7_01_hero.png) | ![](docs/screenshots/7_04_overview.png) |
| **Route results** | **My Journeys** |
| ![](docs/screenshots/7_07_results.png) | ![](docs/screenshots/7_10_journeys.png) |
| **Admin overview** | **Admin: Risk & Optimization** |
| ![](docs/screenshots/7_15_admin_overview.png) | ![](docs/screenshots/7_19_risk.png) |

## Two portals

**User Portal:** *Overview · Find Safest Route · My Journeys · Saved Places · Profile*
* **My Journeys:** History (every route comparison and road check, with search, filters and PDF
  reports) and Saved journeys (re-check a journey for a new departure time).
* **Saved Places:** add, rename, move and delete places; start or end a route search in one tap.
* **Check road conditions around one place**, available from Overview and My Journeys.

**Admin Portal:** *Overview · Users · Route & Simulation Activity · Road & Weather Data · Risk &
Optimization · Model Settings · AWS & System Health · Audit Logs*
* **Users:** search, roles, activation, and a one-time temporary password reset (never logged).
* **Route & Simulation Activity:** all jobs, the route-analysis inspector, charts, scenarios and the
  synthetic simulation lab.
* **Road & Weather Data:** live provider checks, Google Maps and Google sign-in status, request log,
  cache.
* **Risk & Optimization:** Greedy vs MILP runs, the **3D digital twin** with animated fog, and the
  risk, fog and optimiser models.
* **Model Settings:** every change is validated and audited.
* **AWS & System Health:** live status; a service shows as connected only when a real check passes.
* **Audit Logs:** filterable; never contains passwords or tokens.

**Sign-in:** email and password, or **Continue with Google** (Google Identity Services, verified on
the server). Google sign-in can never create or promote an administrator. *Forgot password* is
honest: there is no email service, so it points to an administrator reset instead of pretending an
email was sent.

## Architecture

```mermaid
flowchart LR
  U[Browser] -->|HTTPS| G[Amazon API Gateway<br/>HTTP API]
  G --> A[API Lambda<br/>FastAPI + React app]
  A -->|async invoke| W[Worker Lambda<br/>routing · weather · fog · risk · MILP]
  A & W --> D[(Amazon DynamoDB<br/>single table)]
  A & W --> S[(Amazon S3<br/>results · reports)]
  A & W --> C[Amazon CloudWatch Logs]
  P[SSM Parameter Store] -.->|session secret| A
  W -->|OSRM · Open-Meteo · OSM| X[(Open data providers)]
  U -->|3D terrain tiles| T[(Terrain Tiles<br/>AWS Open Data)]
```

The same code runs in two modes behind one storage interface:

| | Local mode | AWS mode |
|---|---|---|
| Database | SQLite | DynamoDB |
| Results and reports | local files | S3 |
| Background jobs | thread pool | Worker Lambda |
| Frontend | served by FastAPI at `localhost:8000` | served by the API Lambda through API Gateway |

More: [architecture](docs/architecture.md) · [mathematical model](docs/mathematical_model.md) ·
[optimisation model](docs/optimization_model.md) · [authentication](docs/authentication.md) ·
[API](docs/API.md) · [AWS deployment](docs/AWS_deployment.md) ·
[assumptions & limitations](docs/assumptions_and_limitations.md)

## How we used AWS

| Service | What it does in VisibilitySim |
|---|---|
| **AWS Lambda** (container images) | `visibilitysim-api` runs FastAPI via Mangum and serves the React app; `visibilitysim-worker` runs each route analysis and simulation. Container images are used because NumPy + SciPy (HiGHS MILP) exceed the 250 MB zip limit. |
| **Amazon API Gateway** (HTTP API) | Public HTTPS entry point for the app and every `/api` call, with throttling. |
| **Amazon DynamoDB** | Single-table design (two GSIs): users, jobs, scenarios, model config, optimisation runs, request log, audit log. On-demand billing. |
| **Amazon S3** | Full simulation results, per-route engine output, provider data snapshots and PDF reports. Private, encrypted, 30-day lifecycle. |
| **Amazon CloudWatch** | Structured JSON logs for the API and worker, 14-day retention. |
| **AWS Systems Manager Parameter Store** | Stores the session (JWT) signing secret. |
| **AWS IAM** | Least-privilege policies scoped to the table, the bucket and the worker function. |
| **Amazon ECR** | Stores the two Lambda container images (created by SAM). |
| **AWS SAM** | The whole stack is one template: `infrastructure/template.yaml`. |
| **Registry of Open Data on AWS** | Terrain Tiles (`elevation-tiles-prod`) give real elevation for the 3D terrain map. |

The live stack is **`visibilitysim`** in **us-east-1**.

## Deploy to AWS (Windows PowerShell)

Requirements: an AWS account, AWS CLI, AWS SAM CLI, Docker Desktop (running), Python 3.12, Node 20+.

```powershell
# 0. credentials (an IAM user's access key; never commit it)
aws configure                      # region: us-east-1, output: json
aws sts get-caller-identity

# 1. session secret in SSM Parameter Store
$s = python -c "import secrets;print(secrets.token_urlsafe(48))"
aws ssm put-parameter --name /visibilitysim/jwt-secret --type String --value $s --region us-east-1

# 2. build the frontend (it is bundled into the API Lambda image)
cd frontend
npm install
npm run build
cd ..

# 3. build and deploy
sam build --template-file infrastructure/template.yaml
sam deploy --resolve-s3 --resolve-image-repos --template-file .aws-sam/build/template.yaml `
  --stack-name visibilitysim --region us-east-1 --capabilities CAPABILITY_IAM --no-confirm-changeset `
  --parameter-overrides "JwtSecretParameterName=/visibilitysim/jwt-secret" `
  "AllowedOrigin=https://<your-api-id>.execute-api.us-east-1.amazonaws.com" `
  "GoogleClientId=<your-google-client-id>" "ContactEmail=<your-email>"
```

The deploy prints `ApiUrl`; that is the app's address. Then create the first user and admin in
DynamoDB (the script asks for emails and passwords):

```powershell
$env:VISIM_MODE="aws"
$env:AWS_REGION="us-east-1"
$env:VISIM_DYNAMODB_TABLE="visibilitysim-table"
$env:VISIM_S3_BUCKET="<BucketName from the deploy output>"
$env:VISIM_WORKER_FUNCTION="visibilitysim-worker"
$env:VISIM_JWT_SECRET=python -c "import secrets;print(secrets.token_urlsafe(48))"
python scripts\seed_demo.py
```

For Google sign-in, add the `ApiUrl` to **Authorized JavaScript origins** of your OAuth client.

**Notes from our deployment**
* Open the app with **`https://`**; API Gateway does not serve plain HTTP.
* New AWS accounts have a Lambda concurrency limit of 10, so the template does **not** reserve
  concurrency for the worker (reserving any would fail with "decreases account's
  UnreservedConcurrentExecution below its minimum value of [10]").
* Writing JSON with PowerShell 5.1 `Set-Content -Encoding utf8` adds a BOM that SAM cannot read; use
  Python to write `sam local` env files.
* **Cost:** Lambda, API Gateway, DynamoDB on-demand, S3 and CloudWatch stay within free-tier or
  near-zero at demo scale; ECR image storage may cost a few cents a month. Create a **Zero spend
  budget**, and remove everything with
  `sam delete --stack-name visibilitysim --region us-east-1` when you no longer need it.

## Run locally (no AWS needed)

Requirements: Python 3.12+ and Node 20+.

**Windows PowerShell**

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
$env:VISIM_JWT_SECRET=python -c "import secrets;print(secrets.token_urlsafe(48))"
python ..\scripts\seed_demo.py            # asks for demo user/admin emails and passwords
cd ..\frontend; npm install; npm run build; cd ..\backend
uvicorn src.main:app --port 8000          # open http://localhost:8000
```

**macOS / Linux**

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
export VISIM_JWT_SECRET=$(python -c "import secrets;print(secrets.token_urlsafe(48))")
python ../scripts/seed_demo.py
(cd ../frontend && npm ci && npm run build)
uvicorn src.main:app --port 8000          # open http://localhost:8000
```

Optional keys:
* **Google Maps** (2D basemap): put `VITE_GOOGLE_MAPS_API_KEY=...` in `frontend/.env.local` (git-ignored)
  and rebuild. Without it, the map falls back to OpenStreetMap and says so.
* **Google sign-in:** set `VISIM_GOOGLE_CLIENT_ID` and add `http://localhost:8000` to the OAuth client's
  Authorized JavaScript origins. See [docs/authentication.md](docs/authentication.md).
* Set `VISIM_CONTACT_EMAIL` so OpenStreetMap and Open-Meteo can identify the app.

**Lambda container locally:** after `sam build`, `sam local start-api --template-file
.aws-sam/build/template.yaml --env-vars local-env.json`, then open `http://127.0.0.1:3000/api/health`.

## Technology

**Frontend:** React 19, TypeScript, Vite, Tailwind CSS 4, Three.js, React Three Fiber, MapLibre GL,
Leaflet, Framer Motion, Recharts, Zustand, React Router, Lucide; fonts Bricolage Grotesque and Public
Sans.
**Backend:** Python 3.12, FastAPI, Pydantic v2, NumPy, SciPy (`scipy.optimize.milp` / HiGHS), NetworkX,
httpx, PyJWT, argon2-cffi, google-auth, ReportLab, Mangum, boto3.
**Data:** OSRM and OpenStreetMap (routes and roads), Open-Meteo (forecast and historical weather),
Nominatim / Photon (place search), Terrain Tiles on AWS Open Data (elevation), Google Maps (optional
basemap).
**AWS:** Lambda, API Gateway, DynamoDB, S3, CloudWatch, SSM Parameter Store, IAM, ECR, SAM.

## Scientific model (summary)

```
Formation   S = max(0, RH − RH₀)/(100 − RH₀) · exp(−|T − Td| / τ)
Fog         dF/dt = D Σ w(Fⱼ − Fᵢ) − upwind advection + a·S·(1 − F) − λF      F ∈ [0, 1]
Visibility  V = 3.912 / (β_clear + k_f·F)   (Koschmieder)                    20 km … 40 m
Risk        100 · (0.65 H_vis + 0.20 H_road + 0.15 H_geom)                   Low <25 ≤ Moderate <50 ≤ High <75 ≤ Critical
MILP        min Σ L·E·(1 − Σ eff·x) + c·cost + s·switches
            s.t. budget, per-period count, capacity, availability, compatibility, eff cap, min duration
```

These are modelled estimates, not measurements. Risk is not an accident probability, and
recommendations deploy nothing physically.

## Security

* Argon2id password hashing; HttpOnly session cookie + double-submit CSRF token; token revocation on
  logout, password change and admin reset; rate limiting; audit log without secrets.
* Google ID tokens are verified on the server (issuer, audience, expiry, verified email). Accounts are
  linked only after the existing password is confirmed.
* No secrets in the repo: the JWT secret lives in SSM, API keys in git-ignored `.env.local` files.

## Tests

| Suite | Command | Result |
|---|---|---|
| Backend: engine, optimiser, auth/RBAC (incl. 18 Google sign-in tests with real `google-auth` verification), all APIs, route finder on recorded OSRM responses, saved places, exports, AWS storage via moto | `cd backend && pytest` | **125 passed** |
| Frontend: components, route results, Google sign-in flows, saved places, navigation, AWS showcase | `cd frontend && npm test` | **45 passed** |
| Type check + production build | `npm run build` | passes |
| Browser walkthroughs (headless Chrome, recorded provider responses) | landing → login → route → results → 3D → journeys → all admin sections | **0 page errors** |

## Project structure

```
backend/         src/{api,auth,geo,simulation,environment,risk,optimizer,storage,reports,services,schemas}, worker.py, main.py, tests/, Dockerfile
frontend/        src/{app,components,pages/{public,user,admin},services,store,types,test}
infrastructure/  template.yaml (AWS SAM), samconfig.toml
data/scenarios/  built-in synthetic scenarios
docs/            model, optimisation, API, auth, AWS, data sources, screenshots, openapi.json
scripts/         seed_demo.py, run_local.py, generate_scenario.py, verify_aws.py
```

## Limitations and future scope

The fog model is reduced-order; Open-Meteo weather comes from roughly 9–11 km grid cells, so nearby
sections often share one weather series. Fog is modelled, not observed, and risk weights are not yet
calibrated on crash data. Future scope: calibration against visibility-station data, ensemble runs,
hosting the frontend on S3 + CloudFront, and route alerts before departure.

## Team

Aanya Goel (team lead) · Yashaswi Singh ([@Yashaswi2907](https://github.com/Yashaswi2907)) · Bhumi · Mahishika

## Credits and disclosure

Open-source libraries listed above (MIT/BSD/Apache/OFL licences). Road data © OpenStreetMap
contributors (ODbL). Weather data by Open-Meteo.com (CC BY 4.0). Elevation: Terrain Tiles, Registry of
Open Data on AWS. Basemap: Google Maps (when configured). Details in
[docs/data_sources.md](docs/data_sources.md).
**AI coding tools:** this project was written with the help of Claude (Anthropic).
