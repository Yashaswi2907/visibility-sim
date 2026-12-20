# Test fixtures

| File | Origin |
|---|---|
| `openmeteo_forecast_delhi.json` | Real Open-Meteo `/v1/forecast` response for two Delhi points, retrieved 2026-12-19 14:00 IST. |
| `openmeteo_archive_delhi_2025-12-28.json` | Real Open-Meteo archive (ERA5 reanalysis) response for 2025-12-28, same points. `visibility` is null in the archive. |
| `openmeteo_geocoding_shimla.json` | Real Open-Meteo geocoding response for "Shimla". |
| `overpass_connaught_place.json` | Real Overpass API response (`out tags geom`) for primary/secondary/tertiary roads within 300 m of Connaught Place, New Delhi, OSM base 2026-12-19T08:30Z. © OpenStreetMap contributors, ODbL. A few non-English `name:*` tags were trimmed; geometry is unchanged. |
| `nominatim_search_connaught.json` | **Hand-written** from the documented Nominatim `jsonv2` format (the public instance refused the retrieval browser). Coordinates are illustrative and only used to test parsing. |

The workspace that runs the tests has no internet access, so live provider calls are replaced by these
responses through `httpx.MockTransport`.
