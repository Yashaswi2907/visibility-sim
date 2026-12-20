# VisibilitySim on AWS

This page lists the AWS services VisibilitySim actually uses and what each one does. The single
source of truth is `infrastructure/template.yaml`, which is validated with `cfn-lint`.

## Services

| Service | Resource | What it does in VisibilitySim |
|---|---|---|
| Amazon API Gateway | `AWS::Serverless::HttpApi` | The single HTTPS entry point. Routes `/{proxy+}` to the API Lambda. CORS is limited to `AllowedOrigin`. |
| AWS Lambda (API) | container image, 1024 MB, 29 s | FastAPI app (via Mangum): login and roles, validation, creating jobs, results, reports and admin APIs. It answers `202` immediately for long work. |
| AWS Lambda (worker) | container image, 1024 MB, 300 s, reserved concurrency 5 | Invoked asynchronously per job. Fetches OpenStreetMap roads and Open-Meteo weather, then runs the fog → visibility → risk → hazard pipeline and the Greedy/MILP optimiser. |
| Amazon DynamoDB | single table, on-demand | Users, simulations (status, summary, configuration snapshot), scenarios, system configuration, optimisation runs, audit log, external-data request log. |
| Amazon S3 | private bucket, AES-256, public access blocked | `simulations/<id>/result.json`, `inputs.json` (the exact provider data used), `optimization.json`, PDF reports, provider response cache, saved trips. |
| Amazon CloudWatch Logs | two log groups, 14-day retention | API and worker logs, including structured `job_started` / `job_completed` events. |
| AWS Systems Manager Parameter Store | `/visibilitysim/jwt-secret` | The JWT signing secret. Nothing secret is stored in code or in the template. |
| AWS SAM | deployment tool | Builds the container image and creates the stack. It is not a runtime service. |

## Request flow (AWS Cloud Mode)

1. The browser calls `POST /api/checks` (or `/api/real-world/simulations`, `/api/simulations`, `/api/trips`).
2. API Gateway forwards the request to the API Lambda.
3. The API Lambda checks the session cookie and CSRF token, validates the input and stores a `QUEUED` simulation in DynamoDB.
4. The API Lambda invokes the worker Lambda asynchronously (`InvocationType=Event`) and returns `202`.
5. The worker sets status `RUNNING`, retrieves roads, elevation and weather (cached in S3), runs the engine and the optimiser, writes results to S3, and sets `COMPLETED` (or `FAILED` with a readable reason) in DynamoDB.
6. The frontend polls `GET /api/simulations/<id>` and then loads `/summary`, `/results` and `/report`.
7. Logs from both functions go to CloudWatch.

## Local mode vs AWS Cloud Mode

The same Python code runs in both modes. `VISIM_MODE` selects the implementation:

| | Local | AWS |
|---|---|---|
| Job runner | thread pool in the server process | worker Lambda |
| Metadata | SQLite | DynamoDB |
| Files | local folder (`VISIM_DATA_DIR`) | S3 |
| Logs | console | CloudWatch |

The interface shows **LOCAL MODE** or **AWS CLOUD MODE**. `GET /api/public/platform` reports each
service as:

* **IMPLEMENTED**: verified by the running deployment on this request (the request arrived via API
  Gateway, this code is running inside Lambda, the table and bucket answered, and the log group exists).
* **CONFIGURED**: defined in the SAM template, but this server is not running on AWS (local mode).
* **NOT VERIFIED**: running in AWS mode, but the check failed.

Nothing is shown as working just because an environment variable is set.

## What is not on AWS

* The React frontend is not part of the stack. Serve `frontend/dist` from any static host (or
  locally) and build it with `VITE_API_BASE=<ApiUrl output>`.
* OpenStreetMap (Nominatim, Overpass), Open-Meteo and Google Maps are external services.

## Cost guards

On-demand DynamoDB, a private S3 bucket, worker concurrency capped at 5, 14-day log retention, and
no NAT gateway or VPC. Lambda and DynamoDB have free-tier allowances, but not every usage level is
free. Check your own account and credits. Deployment steps are in `docs/AWS_deployment.md`.
