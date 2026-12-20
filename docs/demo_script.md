# Demo script (< 3 minutes)

Preparation: `python scripts/seed_demo.py`, start the app, open two browser profiles.

## A — User Panel (~1:45)
1. `/` — hero 3D is a live engine run ("live output" label). Click **User Login**.
2. Sign in as the demo user → **Overview** (empty state on a fresh install).
3. **Simulation Workspace** → scenario **Moving Fog Front**, budget 40, Greedy + MILP → **Start**.
   Status goes QUEUED → RUNNING → COMPLETED (real job).
4. Press **Play** — fog drifts east, roads recolour, ▼ markers appear on High/Critical roads.
5. Click a road → inspector shows temperature, RH, dew point, visibility and risk curves.
6. **Hazard Intelligence** → "Safe now, hazardous later" chips; filter **High**; click a row (camera focuses).
7. **Optimization Center** → **Run Greedy**, **Run MILP**; compare exposure bars, read "why selected",
   scrub the timeline to see signage / speed / patrol markers switch on.
8. **Simulation History** → open, compare two runs. **Reports** → download the PDF.

## B — Admin Panel (~1:00)
1. Log out → **Admin Login** (show that user credentials are refused there).
2. **Admin Overview** → real counts; **User Management** → inspect demo user.
3. **Simulation Management** → inspect the run just created. **Scenario Management** → built-ins.
4. **Optimization Monitoring**, **System Analytics**.
5. **AWS / Service Health** → LOCAL MODE or AWS MODE with live checks.
6. **Audit Logs** → the logins, failed admin login, submit and optimise actions.

## C — AWS evidence (if deployed, ~0:15)
`python scripts/verify_aws.py` → PASS lines for Lambda, DynamoDB record, S3 object, CloudWatch logs.
