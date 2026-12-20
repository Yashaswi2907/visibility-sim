# Real-world data sources, licences and labelling

| Data | Provider | Endpoint(s) | Licence / terms | Cached |
|---|---|---|---|---|
| Basemap (browser) | Google Maps JavaScript API (Maps Demo Key) | loaded by `@googlemaps/js-api-loader` | Google Maps Platform ToS / Maps Demo Project Terms | by Google |
| Place search, reverse geocoding | Nominatim (OSMF) | `nominatim.openstreetmap.org/search`, `/reverse` | ODbL data; [Nominatim usage policy](https://operations.osmfoundation.org/policies/nominatim/) | 7 days |
| Place search fallback | Open-Meteo geocoding (GeoNames) | `geocoding-api.open-meteo.com/v1/search` | CC BY 4.0 | 7 days |
| Road geometry and tags | OpenStreetMap via the Overpass API | `overpass-api.de`, `maps.mail.ru`, `overpass.kumi.systems` (in order) | ODbL 1.0, "© OpenStreetMap contributors" | 7 days |
| Current weather, forecast | Open-Meteo Forecast API | `api.open-meteo.com/v1/forecast` | CC BY 4.0; free for non-commercial use | 15–30 min |
| Historical weather | Open-Meteo Historical API (ERA5 / ECMWF IFS) | `archive-api.open-meteo.com/v1/archive` | CC BY 4.0 | kept |
| Elevation | Open-Meteo Elevation API (Copernicus DEM GLO-90) | `api.open-meteo.com/v1/elevation` | Copernicus licence via Open-Meteo | kept |

All provider calls go through the backend (`backend/src/geo/providers.py`). Each call is logged with
its source, status, duration and cache hit, and the admin **Real-World Data** page is built from that
log.

## Usage-policy compliance

* **Nominatim:** a search runs only when the user submits it, never on each keystroke. There is a
  process-wide limit of at most 1 request per second, an identifying `User-Agent` (set
  `VISIM_CONTACT_EMAIL`), results are cached, and attribution is shown. No bulk or scheduled geocoding
  is done. For heavier use, point `VISIM_NOMINATIM_URL` at your own instance.
* **Overpass:** called only after the user confirms a region (max `VISIM_MAX_REGION_KM2`, default
  320 km²). Results are cached for 7 days per region and road-class set.
* **Open-Meteo:** no key. The free tier is for non-commercial use only (about 10 000 calls a day).
  Attribution reads "Weather data by Open-Meteo.com". Commercial use needs an Open-Meteo subscription.
* **Google Maps:** basemap only. Nothing is scraped, no tiles are extracted, and Google's attribution
  is never hidden.

## Rate limits and retries

Temporary Open-Meteo failures (HTTP 429, 5xx, network errors) are retried twice, after 4 s and 12 s, or
after the provider's `Retry-After` time (at most 30 s). If they still fail, the run fails and says why.
Nothing is substituted.

**Load weather** in the real-world workspace fetches exactly the request the simulation will make. The
run then reuses that cached response (forecast for 30 minutes, historical indefinitely) and makes no
second weather call. Changing the duration, date, start hour or region clears the loaded weather.

## How values are labelled in the UI

| Label | Meaning |
|---|---|
| REAL DATA | Taken as-is from a provider (OSM tag, Open-Meteo grid value). |
| FORECAST | Open-Meteo model forecast. It is not an observation. |
| HISTORICAL | Open-Meteo reanalysis/model archive. It is not a roadside station reading. |
| MODELLED | Computed by VisibilitySim: fog density, visibility, risk, interventions, elevation-adjusted temperature. |
| ASSUMED | A default used because the source has no value (for example speed from the road class when `maxspeed` is missing). |
| SYNTHETIC | Produced by the synthetic laboratory; not tied to a real place. |

Missing OSM attributes (surface, lanes, speed limit, name) are shown as "unavailable". Missing weather
variables (Open-Meteo has no historical visibility, for example) are listed as "not provided" and are
never filled in. When all roads fall in one Open-Meteo grid cell, they share one weather series and
the UI says so.

## Real-world pipeline

1. Region → Overpass query (`way["highway"~classes]` inside the region) → ways are split at shared
   vertices into a NetworkX graph, with geodesic (haversine) lengths and stable IDs `W<wayid>-<n>`.
2. Weather sample points (the centroid, plus quadrant points for regions wider than 6 km) → Open-Meteo
   hourly data. Each segment takes the series of its nearest grid cell, interpolated linearly in time.
3. Optional elevation → lapse-rate adjustment of temperature and dew point (labelled MODELLED).
4. The existing fog, visibility, risk and optimiser engines run unchanged on the real graph.
5. The inputs are saved with the run (`simulations/<id>/inputs.json`) so the run can be reproduced.

## Routes and place suggestions (route finder)

| Source | Used for | Licence / policy | Notes |
|---|---|---|---|
| OSRM (`router.project-osrm.org`, `VISIM_OSRM_URL`) | Route alternatives, distance, duration, steps | Data © OpenStreetMap contributors (ODbL). The public server is a demo with fair-use limits. | Up to 3 alternatives; cached for 24 h |
| Google Routes API (optional) | Route alternatives | **Billed by Google.** Used only if `VISIM_GOOGLE_ROUTES_KEY` is set on the server. | Off by default |
| Photon (`photon.komoot.io`, `VISIM_PHOTON_URL`) | Suggestions while typing | OSM data, fair use | Falls back to Open-Meteo geocoding; cached for 7 days |
| Leaflet + OpenStreetMap tiles | Map when no Google Maps key is configured | © OpenStreetMap contributors, tile usage policy | The map is labelled "OpenStreetMap map" |

## 3D terrain map

| Source | Used for | Licence / policy |
|---|---|---|
| Terrain Tiles on AWS Open Data (`s3.amazonaws.com/elevation-tiles-prod`, terrarium encoding) | Real elevation for the tilted 3D route map and hillshade | Open data (multiple sources, see the AWS Open Data registry entry); free, no key |
| OpenStreetMap standard tiles (`tile.openstreetmap.org`) | Streets on the 3D map and the 2D fallback map | © OpenStreetMap contributors (ODbL); OSMF tile usage policy (light use, attribution shown) |

Google's photorealistic 3D (Map Tiles API) is not used because it needs a billed key. The 3D map is
MapLibre GL rendering the sources above.
