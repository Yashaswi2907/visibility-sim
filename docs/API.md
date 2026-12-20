# REST API

Interactive OpenAPI docs: `http://localhost:8000/docs`. Machine-readable contract: `docs/openapi.json`.

All errors use `{"error": {"status": <code>, "message": <text>, "details"?: [...]}}`.
Unsafe cookie-authenticated requests must send `x-visim-csrf`.

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | /api/health | public | mode LOCAL/AWS |
| GET | /api/public/preview | public | cached real engine run for the landing page |
| POST | /api/auth/register | public | always creates USER |
| POST | /api/auth/user/login · /api/auth/admin/login | public | role-checked portals |
| POST | /api/auth/logout · /api/auth/change-password | signed in | revoke all tokens |
| GET | /api/auth/me | signed in | user, mode, csrf_token |
| GET | /api/user/dashboard · /api/user/profile; PATCH /api/user/profile | USER | |
| GET | /api/scenarios · /api/scenarios/{id} | signed in | published system + own private |
| POST · PATCH · DELETE | /api/user/scenarios[/{id}] | USER | own private scenarios only |
| POST | /api/simulations | signed in | 202, QUEUED; scenario_id or params |
| GET | /api/simulations/history | signed in | own records; status, scenario, sort, page |
| GET | /api/simulations/{id} · /results | owner or ADMIN | results only when COMPLETED |
| POST | /api/simulations/{id}/optimize | owner | method none/greedy/milp, budget, greedy_fallback |
| GET | /api/simulations/{id}/export?format= | owner or ADMIN | json, csv_timeseries, csv_risk, optimization, pdf |
| DELETE | /api/simulations/{id}[?confirm=true] | owner; ADMIN with confirm | not while QUEUED/RUNNING |
| GET | /api/admin/dashboard · users · users/{id} · simulations · scenarios · analytics · optimization · system-health · configuration · audit-logs · profile | ADMIN | pagination via page, page_size |
| PATCH | /api/admin/users/{id}/status · /role | ADMIN | last active admin protected |
| POST | /api/admin/simulations/{id}/cancel | ADMIN | QUEUED only |
| POST · PATCH · DELETE | /api/admin/scenarios[/{id}] | ADMIN | built-ins cannot be deleted; delete needs confirm |
| PATCH | /api/admin/configuration | ADMIN | `{"values": {...}}`, validated, audited |

## Real-world endpoints

All of these require a USER or ADMIN session unless marked public. Every provider call is logged and
cached (see `docs/data_sources.md`).

| Method | Path | Notes |
|---|---|---|
| GET | `/api/geo/search?q=` | Nominatim (on submit only), falls back to Open-Meteo geocoding; returns `source` and `fallback_reason` |
| GET | `/api/geo/reverse?lat=&lon=` | Nominatim reverse |
| POST | `/api/geo/region` | Validates circle / rectangle / polygon (area limit, self-intersection); returns `region_id`, area, centroid, ring |
| GET | `/api/geo/road-network?region_id=&classes=&refresh=` | OSM roads via Overpass → graph. Returns 503 if every endpoint fails and nothing is cached (no road network is fabricated); serves a stale cache with a warning |
| GET | `/api/geo/road-segment/{segment_id}?region_id=` | One segment with its tags |
| GET | `/api/weather/current?lat=&lon=` | Open-Meteo current conditions |
| GET | `/api/weather/forecast?lat=&lon=&hours=` | Hourly forecast (≤ 72 h) |
| GET | `/api/weather/historical?lat=&lon=&start_date=&end_date=` | Archive (≤ 31 days, ≥ 2 days ago) |
| GET | `/api/weather/health` | Live check of Open-Meteo |
| POST | `/api/real-world/simulations` | Queues a real-world run (202). Body: region, location, road_classes, weather_mode, start_date/start_hour (historical), duration_h, time_step_min, resource_budget, optimizer, model |
| GET | `/api/real-world/simulations/{id}` · `/results` · `/weather` · `/roads` | Owner or admin only |
| GET | `/api/data-sources/metadata` | **Public.** Attribution, licences, label meanings |
| GET | `/api/data-sources/status` | Live provider checks |
| GET | `/api/admin/data-sources?live=` | ADMIN: request stats per source, cache, failures |
| GET | `/api/admin/geographic-usage` | ADMIN: real vs synthetic runs, regions, freshness, failed retrievals |

## Simple User Portal endpoints

| Method | Path | Notes |
|---|---|---|
| POST | `/api/checks` | `{place, area: nearby\|small\|large, when: now\|next_hours\|tomorrow\|custom, start_local?}`. Builds a real-world run from the admin defaults; 202. |
| GET | `/api/simulations/{id}/summary` | Plain-language summary: overall level, counts, lowest visibility, risk window, reasons, advice, measures, weather, timeline, roads |
| GET | `/api/simulations/{id}/report` | Plain-language PDF (the technical PDF stays at `/export?format=pdf`) |
| GET / POST | `/api/trips` | List or create trips (straight-line corridor or start/destination areas; no routing claims) |
| DELETE | `/api/trips/{id}` | Delete a saved trip (its results stay in history) |
| GET | `/api/public/platform` | **Public.** LOCAL/AWS mode and per-service IMPLEMENTED / CONFIGURED / NOT VERIFIED |
| GET | `/api/admin/model-info` | ADMIN: visibility constants, risk weights and thresholds, fog defaults, road settings, optimiser formulation |

## Route finder endpoints

See [route_analysis.md](route_analysis.md) for the pipeline and the score.

| Method | Path | Role | Purpose |
|---|---|---|---|
| POST | `/api/routes/analyze` | USER | Start an analysis: `{origin:{name,lat,lon}, destination:{…}, departure:"now"\|"YYYY-MM-DDTHH:MM"}` → 202 + record. 422 for bad departures, 429 when too many jobs are running. |
| GET | `/api/routes/{id}/progress` | owner/ADMIN | Real stage index, stage names, live counts, error |
| GET | `/api/routes/{id}` | owner/ADMIN | Routes, metrics, sections, risk windows, advice, ranking, explanation |
| GET | `/api/routes/{id}/route/{k}` | owner/ADMIN | Full engine output for route k (3D) |
| POST | `/api/routes/{id}/cancel` | owner/ADMIN | Cancel |
| GET | `/api/routes/{id}/report` | owner/ADMIN | PDF |
| GET | `/api/routes/{id}/export?format=json\|csv` | owner/ADMIN | Per-section data |
| GET | `/api/geo/suggest?q=` | USER | Place suggestions (Photon, Open-Meteo fallback) |
| GET/POST/DELETE | `/api/trips`, `/api/trips/{id}` | USER | Saved journeys `{name?, origin, destination, analysis_id?}` |
| POST | `/api/trips/{id}/recheck` | USER | Re-run a saved journey: `{departure}` |

## Google sign-in endpoints

See [authentication.md](authentication.md#google-sign-in-google-identity-services).

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/auth/providers` | public | `{google: {enabled, client_id}}`. The client ID is a public value. |
| POST | `/api/auth/google` | public | `{credential: <Google ID token>, portal: "user"\|"admin"}`. Returns the same `{user, csrf_token, redirect}` as the password logins, or `409 {code:"link_required", link_token, email}`, or `403` "This Google account is not authorized for administrator access." |
| POST | `/api/auth/google/link` | public (link token) | `{link_token, password}`. Proves ownership of the existing account, links Google and signs in. |
| POST | `/api/auth/google/connect` | session + CSRF | `{credential}`. Connects Google from My Account / Admin profile. |
| POST | `/api/auth/google/disconnect` | session + CSRF | Only for accounts that also have a password. |

`User` objects now include `auth_methods` (`["password"]`, `["google"]` or both) and `google_email`.

## Saved places, password reset

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/places` | user | Your saved places. |
| POST | `/api/places` | user + CSRF | `{label, name, lat, lon}`. Up to 50; labels are unique per user. |
| PATCH | `/api/places/{id}` | user + CSRF | Rename or move a place (`lat` and `lon` together). |
| DELETE | `/api/places/{id}` | user + CSRF | Delete a place. |
| POST | `/api/auth/forgot-password` | public | `{email}`. Returns `{email_delivery: false, message}`, the same for every address; no email service is configured. |
| POST | `/api/admin/users/{id}/reset-password` | admin + CSRF | One-time temporary password, returned once. Ends the user's sessions; audited without the password. |

`POST /api/auth/register` also accepts `accepted_terms: true` (stored as `terms_accepted_at`).
