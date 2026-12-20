# Find Your Safest Route — how it works

The main user feature. The user enters a start, a destination and a departure time (now, or a chosen
time). VisibilitySim asks a routing service for the real route alternatives, checks the weather
along each one **for the time the traveller would reach each section**, runs the existing fog,
visibility and risk engine on every section, and recommends the evaluated route with the lowest
estimated winter-related risk.

There is one engine. Route analysis feeds the same `run_real` pipeline used by place checks; it does
not reimplement fog, visibility or risk.

## Pipeline (`backend/src/simulation/route_analysis.py`)

| # | Stage shown to the user | What actually happens |
|---|---|---|
| 1 | Finding available routes | `geo/routing.get_routes`: OSRM `route/v1/driving` with `alternatives=3`, full polyline and steps. Responses are normalised and cached for 24 h. Places less than 300 m apart are rejected. |
| 2 | Collecting weather information | Weather points every ~15 km over **all** routes, deduplicated on a 0.08° grid and capped at 60, then one multi-location Open-Meteo request (forecast with past hours for spin-up, or archive for past dates). Elevation is sampled at 3 points per section. |
| 3 | Examining road conditions | Each route is split into sections of ~5 km (at most 120 per route). Section names and refs come from the provider steps; the provider's average speed is used per section. |
| 4 | Estimating fog and visibility | Each route runs through `run_real` as a chain graph. The run starts at departure − 3 h, so fog can form before the traveller sets off. |
| 5 | Comparing winter-related risks | For every section, the risk is read at the **estimated arrival time** there (ETA is interpolated from the provider's step distances and durations). Main factor = the largest weighted component (visibility, road or geometry hazard). Trend = change in risk one hour later. |
| 6 | Preparing your recommendation | Score, rank, explanation and at most 3 context-aware actions. |

Progress is written to `simulations/{id}/progress.json` after each stage really finishes. The
waiting screen polls it and never shows a stage as done early or an invented percentage. Cancel sets
the record to `CANCELLED`, and the job checks for that between stages.

## Score and ranking

For each evaluated route, with section risks weighted by section length:

```
score = R̄ + a_high · P_high + a_crit · P_crit + a_peak · max(0, R_max − θ_high)
```

* `R̄` is the distance-weighted mean risk (0–100).
* `P_high` and `P_crit` are the % of the route at high-or-worse and at critical.
* `R_max` is the worst section's risk, and `θ_high` is the high threshold.

Defaults: `a_high = 0.5`, `a_crit = 1.0`, `a_peak = 0.25`. Admins change them in **Model Settings →
Route ranking**. Every change is validated and audited, and each result keeps the settings it was
computed with.

**Tie rule:** routes whose scores are within `tie_margin` (default 3) of the best are treated as
equally safe, and the **faster** of them is recommended. The explanation says so.

**Honesty rules enforced in code:**
* Only the routes the provider returned are shown. If only one comes back, the result says
  "Only one route was returned…" and does not present it as a comparison.
* A route that could not be evaluated (for example, missing weather) is shown as *Not evaluated* with
  its reason, and is never ranked or recommended.
* The explanation lists only differences that exist in the numbers, such as km of high-risk road,
  mean risk, worst section and lowest visibility.
* Visibility is a model estimate, not a roadside sensor reading. No route is called "safe", only
  "lowest estimated winter-related risk among the evaluated routes".

## Departure time

* **Leave now / up to ~4 days ahead:** Open-Meteo forecast.
* **A date at least 2 days in the past:** Open-Meteo archive (a replay of real past weather).
* **The last 2 days:** rejected (422) because the archive is not complete yet.

## Providers and cost

| Purpose | Default | Cost / policy | Override |
|---|---|---|---|
| Routes | OSRM public demo server (`router.project-osrm.org`), OpenStreetMap data | Free; a demo server with fair-use limits and no SLA. Self-host OSRM for production. | `VISIM_OSRM_URL` |
| Routes (optional) | Google Routes API | **Billed.** Used only if the server-side `VISIM_GOOGLE_ROUTES_KEY` is set. Never sent to the browser. | — |
| Place suggestions while typing | Photon (`photon.komoot.io`), falling back to Open-Meteo geocoding | Free | `VISIM_PHOTON_URL` |
| Place search on Enter | Nominatim (its policy forbids autocomplete, so it is used only on submit) | Free, 1 req/s | `VISIM_NOMINATIM_URL` |
| Weather | Open-Meteo forecast / archive | Free, non-commercial | — |
| Map | Google Maps JS (when `VITE_GOOGLE_MAPS_API_KEY` is set), otherwise Leaflet + OpenStreetMap tiles, labelled as such | Google: within its free tier. OSM tiles: fair-use. | — |

"Start in Google Maps" opens a normal Google Maps directions URL with up to 6 waypoints from the
chosen route. Google may still adjust the route between the waypoints; the UI says so.

## API

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/routes/analyze` | `{origin, destination, departure: "now" \| ISO local}` → simulation record (202) |
| GET | `/api/routes/{id}/progress` | `{status, stage, stages, detail{routes_found, weather_points, segments, …}, error}` |
| GET | `/api/routes/{id}` | Summary: routes, metrics, sections, windows, advice, ranking, explanation |
| GET | `/api/routes/{id}/route/{k}` | Full engine output for one route (3D view) |
| POST | `/api/routes/{id}/cancel` | Cancel a running analysis |
| GET | `/api/routes/{id}/report` · `/export?format=json\|csv` | PDF report, CSV per section, JSON |
| GET | `/api/geo/suggest?q=` | Place suggestions |
| POST | `/api/trips/{id}/recheck` | Re-run a saved journey with a new departure |

## Tests

`backend/tests/test_routes.py` uses **real recorded OSRM responses** (Delhi→Shimla returns 2
routes, Chandigarh→Shimla returns 1). It covers:

* normalisation, segmentation and weather-point limits;
* that a humid band over only one route's corridor **flips the recommendation**: a band on Route B's
  western corridor makes A the recommendation, and a band on A's eastern corridor makes B the
  recommendation;
* the single-route message;
* that an unevaluated route is never recommended;
* routing failures, and the full API flow (progress, results, PDF, CSV, save trip, re-check).

The weather in these tests is test data built from one recorded archive day. It is labelled as test
data and is not presented as real conditions.

## Limitations

* The public OSRM server can be slow or rate-limited, and it returns at most 3 alternatives (often 1–2).
* Weather is sampled every ~15 km. Very local fog (valleys, rivers) between samples is smoothed by
  the model.
* ETA uses the provider's free-flow durations: no traffic, and no stops.
* The model estimates fog and visibility from weather. It does not observe them.
