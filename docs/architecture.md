# Architecture

```mermaid
flowchart LR
  subgraph Browser
    L[Landing /] --- UP[User Panel /user/*]
    L --- AP[Admin Panel /admin/*]
    UP & AP --> S3D[3D scene · React Three Fiber]
  end
  UP & AP -->|REST · HttpOnly JWT cookie · CSRF header| API[FastAPI]
  API --> RBAC{server-side role check}
  API --> D{Job dispatcher}
  D -->|local| TP[Thread pool]
  D -->|aws| W[Worker Lambda]
  TP & W --> ENG[Engine: graph → weather → fog → visibility → risk → hazard]
  ENG --> OPT[Optimiser: baseline · greedy · MILP]
  OPT --> BL[(Blob store: files / S3)]
  API & TP & W --> REPO[(Repository: SQLite / DynamoDB)]
```

## Modules

| Path | Responsibility |
|---|---|
| `backend/src/simulation/road_graph.py` | seeded road graph and geometry (the 3D scene renders these polylines) |
| `backend/src/environment/weather.py` | AR(1) spatially correlated weather, Magnus dew point |
| `backend/src/simulation/fog.py` | formation driver, graph diffusion/advection/dissipation solver |
| `backend/src/risk/` | Koschmieder visibility, hazard components, risk score, future-hazard analysis |
| `backend/src/simulation/engine.py` | pipeline + JSON serialisation `[time][segment]` |
| `backend/src/optimizer/model.py` | baseline, greedy, MILP, feasibility checker, residual risk |
| `backend/src/services/jobs.py` | one job: run engine + optimisers, store blobs, update record (same code locally and in Lambda) |
| `backend/src/storage/` | `Repository` / `BlobStore` interfaces; SQLite + files; DynamoDB + S3 |
| `backend/src/api/` | routers: public, auth, user, scenarios, simulations, admin, real-world, checks/trips, **routes** (route finder) |
| `frontend/src/components/scene3d/` | terrain, roads, fog shader, markers, camera |
| `frontend/src/pages/user`, `pages/admin` | the two separate panels |

## Simulation execution flow

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant R as Repository
  participant W as Worker
  participant S as Blob store
  B->>A: POST /api/simulations
  A->>A: validate (Pydantic + admin limits)
  A->>R: create QUEUED record (config + threshold snapshot)
  A->>W: dispatch (thread or Lambda Event invoke)
  A-->>B: 202 {id}
  loop poll
    B->>A: GET /api/simulations/{id}
  end
  W->>R: RUNNING
  W->>S: result.json
  W->>S: optimization.json
  W->>R: COMPLETED + summary (or FAILED + safe error)
  B->>A: GET /results → 3D scene, hazards, optimisation
```

## Frontend data flow

The 3D scene never invents values. Each frame it reads the shared playback position (a fractional
time index) and linearly interpolates the backend arrays: `series.risk` drives road colour,
`series.fog` drives per-segment haze opacity and the fog particle shader uniform, `series.wind_*`
drives particle drift direction, and the optimiser `schedule` decides which intervention markers are
visible in each decision period.

## Route finder flow

```mermaid
flowchart LR
  UI[Find safest route form] -->|POST /api/routes/analyze| API
  API --> J[job: route_analysis]
  J --> R[OSRM routes] --> S[segment ~5 km] --> W[Open-Meteo along routes, arrival time]
  W --> E[run_real: fog → visibility → risk] --> K[score + rank + explain]
  J -. progress.json per stage .-> P[GET /progress] --> WAIT[waiting screen]
  K --> B[(result.json, route_k.json)] --> RES[Results: map, cards, 3D, actions, PDF]
```

The route job runs on the same dispatcher (a local thread pool or the worker Lambda) and the same
engine as every other run. Details: [route_analysis.md](route_analysis.md).
