"""Real-world data endpoints: geocoding, regions, OSM road networks, Open-Meteo weather,
real-world simulations and data-source status. Third-party data is always returned with its
source, retrieval time and licence; failures are reported, never replaced with invented data."""
from __future__ import annotations

import logging
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, status

from ..geo.providers import OVERPASS_URLS, DataCache, ProviderError
from ..geo.regions import DEFAULT_CLASSES, ROAD_CLASSES, Region, overpass_query
from ..geo.roads import build_road_graph
from ..geo.weather_data import parse_openmeteo
from ..services.context import AppContext
from ..services.jobs import SNAPSHOT_KEYS, load_result, make_providers
from ..simulation.realworld import RealWorldConfig
from ..storage.base import NotFound, new_id, now_iso
from .deps import ctx_dep, current_user, require_admin
from .simulation_routes import ACTIVE, owned_or_admin, sim_out

log = logging.getLogger("visim.api.geo")
router = APIRouter(tags=["real-world"])

ATTRIBUTION = [
    {"id": "google_maps", "name": "Google Maps Platform (Maps JavaScript API)", "role": "2D basemap in the browser",
     "licence": "Google Maps Platform Terms of Service; Maps Demo Key subject to the Maps Demo Project Terms",
     "attribution": "Map data © Google (shown by the map itself; must not be hidden)",
     "url": "https://developers.google.com/maps/documentation/javascript/demo-key",
     "notes": "Basemap only. VisibilitySim does not extract Google tiles or road data. Road geometry used in "
              "the simulation comes from OpenStreetMap, not Google."},
    {"id": "openstreetmap", "name": "OpenStreetMap via the Overpass API", "role": "Road geometry, names and tags",
     "licence": "ODbL 1.0", "attribution": "© OpenStreetMap contributors", "url": "https://www.openstreetmap.org/copyright",
     "notes": "Public Overpass instances are shared, donated resources: requests are only made when a user confirms "
              "a region and results are cached for 7 days."},
    {"id": "nominatim", "name": "Nominatim (OpenStreetMap Foundation)", "role": "Place and road search, reverse lookup",
     "licence": "ODbL 1.0 data; OSMF Nominatim Usage Policy", "attribution": "© OpenStreetMap contributors",
     "url": "https://operations.osmfoundation.org/policies/nominatim/",
     "notes": "Max 1 request/s for the whole application, identifying User-Agent, cached results, no autocomplete "
              "and no bulk geocoding. VisibilitySim searches only when the user submits a query."},
    {"id": "open_meteo", "name": "Open-Meteo (forecast, historical archive, geocoding, elevation)",
     "role": "Weather forecasts, ERA5 reanalysis, place-name fallback, terrain elevation",
     "licence": "CC BY 4.0 data; free API for non-commercial use (< 10 000 calls/day)",
     "attribution": "Weather data by Open-Meteo.com", "url": "https://open-meteo.com/en/terms",
     "notes": "Commercial use requires an Open-Meteo subscription. Elevation is Copernicus DEM GLO-90 "
              "(© DLR / Airbus, provided under the Copernicus programme) served by Open-Meteo."},
]


def _providers(ctx: AppContext):
    return make_providers(ctx.repo, ctx.blobs)


def _provider_http(e: ProviderError) -> HTTPException:
    return HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, f"{e.source}: {e.message}")


def _rate(ctx: AppContext, user: dict, kind: str, limit: int, window: int) -> None:
    if not ctx.limiter.hit(f"{kind}:{user['id']}", limit, window):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, f"too many {kind} requests, please wait a moment")


# ============================================================================= geocoding
@router.get("/api/geo/search")
def geo_search(q: str = Query(min_length=2, max_length=200), limit: int = Query(6, ge=1, le=10),
               user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    _rate(ctx, user, "search", 15, 60)
    try:
        res = _providers(ctx).search(q, limit)
    except ProviderError as e:
        raise _provider_http(e) from None
    return {**res, "attribution": "© OpenStreetMap contributors (Nominatim)" if res["source"] == "nominatim"
            else "GeoNames via Open-Meteo geocoding (places only; roads cannot be searched in fallback mode)",
            "policy": "Search runs only on submit (no autocomplete), max 1 request/s, results cached."}


@router.get("/api/geo/reverse")
def geo_reverse(lat: float = Query(ge=-90, le=90), lon: float = Query(ge=-180, le=180),
                user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    _rate(ctx, user, "search", 15, 60)
    try:
        return _providers(ctx).reverse(lat, lon)
    except ProviderError as e:
        raise _provider_http(e) from None


# ============================================================================= regions + roads
@router.post("/api/geo/region")
def geo_region(region: Region, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    summary = region.summary()
    DataCache(ctx.blobs).put("regions", region.region_id, region.model_dump(mode="json"))
    warnings = []
    if region.area_km2 > 80:
        warnings.append("Large region: include only major road classes to stay under the segment limit.")
    return {**summary, "warnings": warnings}


def _load_region(ctx: AppContext, region_id: str) -> Region:
    hit = DataCache(ctx.blobs).get("regions", region_id)
    if hit is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "unknown region_id; submit the region with POST /api/geo/region")
    return Region(**hit["payload"])


def _classes(classes: str | None) -> list[str]:
    cl = [c.strip() for c in (classes or ",".join(DEFAULT_CLASSES)).split(",") if c.strip()]
    bad = [c for c in cl if c not in ROAD_CLASSES]
    if bad or not cl:
        raise HTTPException(422, f"unsupported road classes {bad}; allowed: {ROAD_CLASSES}")
    return cl


def _roads(ctx: AppContext, region: Region, classes: list[str], refresh: bool) -> tuple[dict, list[str]]:
    p = _providers(ctx)
    warnings: list[str] = []
    try:
        roads = p.overpass(overpass_query(region, classes), region.region_id, classes, refresh=refresh)
    except ProviderError as e:
        stale = p.stale("roads", {"region_id": region.region_id, "classes": sorted(classes), "v": 2})
        if stale is None:
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE,
                                f"Road data could not be retrieved ({e.message}). Try a smaller region, fewer road "
                                "classes, or retry in a few minutes. No road network was fabricated.") from None
        roads = stale
        warnings.append(f"Live retrieval failed ({e.message}); showing CACHED road data from {stale['_cache']['cached_at']}.")
    return roads, warnings


@router.get("/api/geo/road-network")
def road_network(region_id: str, classes: str | None = None, refresh: bool = False,
                 user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    _rate(ctx, user, "road-network", 12, 600)
    region = _load_region(ctx, region_id)
    cl = _classes(classes)
    roads, warnings = _roads(ctx, region, cl, refresh)
    try:
        rg = build_road_graph(roads["elements"], region)
    except ValueError as e:
        raise HTTPException(422, str(e)) from None
    return {"region": region.summary(), "classes": cl, "network": rg.to_dict(), "warnings": warnings,
            "retrieval": {"source": "OpenStreetMap via Overpass API", "endpoint": roads.get("endpoint"),
                          "osm_base": roads.get("osm_base"), "cache": roads.get("_cache"),
                          "licence": "ODbL 1.0 — © OpenStreetMap contributors"}}


@router.get("/api/geo/road-segment/{segment_id}")
def road_segment(segment_id: str, region_id: str, classes: str | None = None,
                 user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    region = _load_region(ctx, region_id)
    roads, _ = _roads(ctx, region, _classes(classes), False)
    rg = build_road_graph(roads["elements"], region)
    for s in rg.to_dict()["segments"]:
        if s["segment_id"] == segment_id:
            return {**s, "source": "© OpenStreetMap contributors", "osm_url": f"https://www.openstreetmap.org/way/{s['osm_id']}"}
    raise HTTPException(404, "segment not found in this road network")


# ============================================================================= weather
def _weather(ctx: AppContext, mode: str, lat: float, lon: float, **kw) -> dict:
    p = _providers(ctx)
    try:
        payload = p.weather(mode, [(lat, lon)], **kw)
        warnings: list[str] = []
    except ProviderError as e:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE,
                            f"Weather could not be retrieved from Open-Meteo ({e.message}). No values were substituted. "
                            "You can retry, or use the Synthetic Lab.") from None
    ds = parse_openmeteo(payload, [(lat, lon)])
    return {**ds.to_dict(), "warnings": warnings}


@router.get("/api/weather/current")
def weather_current(lat: float = Query(ge=-90, le=90), lon: float = Query(ge=-180, le=180),
                    user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    _rate(ctx, user, "weather", 30, 60)
    return _weather(ctx, "current", lat, lon)


@router.get("/api/weather/forecast")
def weather_forecast(lat: float = Query(ge=-90, le=90), lon: float = Query(ge=-180, le=180),
                     hours: int = Query(48, ge=1, le=72), user: dict = Depends(current_user),
                     ctx: AppContext = Depends(ctx_dep)):
    _rate(ctx, user, "weather", 30, 60)
    return _weather(ctx, "forecast", lat, lon, forecast_hours=hours)


@router.get("/api/weather/historical")
def weather_historical(lat: float = Query(ge=-90, le=90), lon: float = Query(ge=-180, le=180),
                       start_date: date = Query(...), end_date: date = Query(...),
                       user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    _rate(ctx, user, "weather", 30, 60)
    if end_date < start_date:
        raise HTTPException(422, "end_date must not be before start_date")
    if (end_date - start_date).days > 31:
        raise HTTPException(422, "historical requests are limited to 31 days")
    if start_date < date(1950, 1, 1) or end_date > (datetime.now(timezone.utc) - timedelta(days=2)).date():
        raise HTTPException(422, "historical data is available from 1950 until about 2 days ago")
    return _weather(ctx, "historical", lat, lon, start_date=start_date.isoformat(), end_date=end_date.isoformat())


@router.get("/api/weather/health")
def weather_health(user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    _rate(ctx, user, "health", 6, 60)
    return {"checks": [c for c in _providers(ctx).health() if c["service"].startswith("open_meteo")],
            "checked_at": now_iso()}


# ============================================================================= real-world simulations
@router.post("/api/real-world/weather-preview")
def real_weather_preview(cfg: RealWorldConfig, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    """Weather for a planned run, fetched with exactly the request the simulation job will make.

    The response is cached, so starting the run straight afterwards reuses it instead of calling Open-Meteo again.
    """
    _rate(ctx, user, "weather", 30, 60)
    wr = cfg.weather_request()
    p = _providers(ctx)
    try:
        payload = p.weather(wr["mode"], wr["points"], start_date=wr.get("start_date"), end_date=wr.get("end_date"),
                            forecast_hours=wr.get("forecast_hours", 48))
    except ProviderError as e:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE,
                            f"Weather could not be retrieved from Open-Meteo ({e.message}). No values were substituted. "
                            "Wait a minute and retry.") from None
    ds = parse_openmeteo(payload, wr["points"])
    return {**ds.to_dict(), "warnings": []}


def create_real_sim(ctx: AppContext, user: dict, cfg: RealWorldConfig, origin: str = "workspace") -> dict:
    """Validate limits, store and dispatch one real-world simulation. Shared by the workspace,
    the simple 'Check road conditions' flow and trips."""
    sc = ctx.system_config()
    if cfg.duration_h > sc.max_duration_h:
        raise HTTPException(422, f"duration exceeds the configured maximum of {sc.max_duration_h} h")
    if cfg.optimizer not in sc.supported_optimizers:
        raise HTTPException(422, f"optimizer '{cfg.optimizer}' is disabled")
    active = sum(ctx.repo.list_simulations(user_id=user["id"], status=s, page_size=200)["total"] for s in ACTIVE)
    if active >= sc.max_concurrent_jobs_per_user:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "too many simulations in progress")
    DataCache(ctx.blobs).put("regions", cfg.region.region_id, cfg.region.model_dump(mode="json"))
    label = cfg.location.name or cfg.region.label or f"{cfg.region.centroid[0]:.4f}, {cfg.region.centroid[1]:.4f}"
    cfg = cfg.model_copy(update={"scenario_name": f"Real-world · {label}"[:120],
                                 "scenario_id": f"real:{cfg.weather_mode}"})
    sim_id = new_id("sim")
    rec = {"id": sim_id, "user_id": user["id"], "scenario_id": cfg.scenario_id, "scenario_name": cfg.scenario_name,
           "status": "QUEUED", "created_at": now_iso(), "duration_h": cfg.duration_h,
           "resource_budget": cfg.resource_budget, "optimization_method": None, "execution_env": ctx.settings.mode,
           "config": {"mode": "real", "origin": origin, "simulation": cfg.model_dump(mode="json"),
                      "system": {k: getattr(sc, k) for k in SNAPSHOT_KEYS}}}
    sim = ctx.repo.create_simulation(rec)
    try:
        ctx.dispatcher.submit(sim_id)
    except Exception as e:  # noqa: BLE001
        log.exception("dispatch failed")
        ctx.repo.update_simulation(sim_id, status="FAILED", error=f"dispatch failed: {type(e).__name__}")
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "could not start the simulation worker") from None
    ctx.audit(user["email"], "simulation.submit", sim_id, details={"mode": "real", "location": label, "origin": origin,
                                                                    "weather_mode": cfg.weather_mode})
    return ctx.repo.get_simulation(sim_id) or sim


@router.post("/api/real-world/simulations", status_code=202)
def submit_real(cfg: RealWorldConfig, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    return sim_out(create_real_sim(ctx, user, cfg))


def _real_sim(ctx: AppContext, sim_id: str, user: dict) -> dict:
    sim = owned_or_admin(ctx, sim_id, user)
    if sim["config"].get("mode") != "real":
        raise HTTPException(404, "not a real-world simulation")
    return sim


def _real_result(ctx: AppContext, sim: dict) -> dict:
    if sim["status"] != "COMPLETED":
        raise HTTPException(409, f"simulation is {sim['status']}")
    try:
        return load_result(ctx.blobs, sim)
    except NotFound:
        raise HTTPException(410, "stored result object is missing") from None


@router.get("/api/real-world/simulations/{sim_id}")
def get_real(sim_id: str, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    return sim_out(_real_sim(ctx, sim_id, user))


@router.get("/api/real-world/simulations/{sim_id}/results")
def real_results(sim_id: str, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    from ..services.jobs import load_optimization

    sim = _real_sim(ctx, sim_id, user)
    return {"simulation": sim_out(sim), "result": _real_result(ctx, sim), "optimization": load_optimization(ctx.blobs, sim_id)}


@router.get("/api/real-world/simulations/{sim_id}/weather")
def real_weather(sim_id: str, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    r = _real_result(ctx, _real_sim(ctx, sim_id, user))
    return {**r["weather"], "series_provenance": r.get("series_provenance"), "assumptions": r.get("assumptions")}


@router.get("/api/real-world/simulations/{sim_id}/roads")
def real_roads(sim_id: str, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    r = _real_result(ctx, _real_sim(ctx, sim_id, user))
    keys = ("segment_id", "osm_id", "osm_url", "road_name", "road_ref", "road_class", "length_m", "latlon",
            "midpoint_latlon", "speed_kmh", "speed_source", "surface", "bridge", "tunnel", "oneway", "lanes",
            "elevation_m", "elevation_source", "grade", "start_node", "end_node", "weather_grid_index")
    return {**r["geo"], "segments": [{k: s.get(k) for k in keys} for s in r["network"]["segments"]]}


# ============================================================================= data sources
@router.get("/api/data-sources/metadata")
def data_sources_metadata():
    return {"sources": ATTRIBUTION, "overpass_endpoints": OVERPASS_URLS,
            "nominatim_policy": "https://operations.osmfoundation.org/policies/nominatim/",
            "labels": {
                "REAL DATA": "Value taken directly from a provider (OSM road attribute, Open-Meteo grid value).",
                "FORECAST": "Open-Meteo numerical weather model forecast, not an observation.",
                "HISTORICAL": "Open-Meteo historical weather (ERA5/ECMWF IFS reanalysis), not a roadside station reading.",
                "MODELLED": "Computed by VisibilitySim (fog density, visibility, risk, elevation-adjusted temperature).",
                "ASSUMED": "Default used because the source has no value (for example speed from road class).",
                "SYNTHETIC": "Generated by the synthetic laboratory; not tied to any real place.",
            },
            "statement": "VisibilitySim combines third-party data with its own modelled outputs. Third-party data "
                         "remains the property of its providers under the licences above."}


def _cache_stats(ctx: AppContext) -> dict:
    c = DataCache(ctx.blobs)
    out = {}
    for kind in ("roads", "weather_forecast", "weather_current", "weather_historical", "geocode", "reverse", "elevation", "regions"):
        entries = c.list(kind)
        out[kind] = {"entries": len(entries), "bytes": sum(e["bytes"] for e in entries),
                     "newest": max((e["cached_at"] for e in entries), default=None),
                     "oldest": min((e["cached_at"] for e in entries), default=None)}
        if kind == "roads":
            out[kind]["items"] = sorted(entries, key=lambda e: e["cached_at"] or "", reverse=True)[:50]
    return out


def _status(ctx: AppContext) -> dict:
    checks = _providers(ctx).health()
    roads = DataCache(ctx.blobs).list("roads")
    checks.append({"service": "local_road_cache", "status": "ok" if roads else "empty",
                   "detail": f"{len(roads)} cached road networks", "latency_ms": None})
    checks.append({"service": "google_maps_js", "status": "browser_check",
                   "detail": "Google Maps loads in each user's browser; its status is verified client-side and is "
                             "never reported by the server.", "latency_ms": None})
    return {"checked_at": now_iso(), "checks": checks}


@router.get("/api/data-sources/status")
def data_sources_status(user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    _rate(ctx, user, "health", 6, 60)
    return _status(ctx)


def _request_stats(reqs: list[dict]) -> list[dict]:
    by: dict[str, list[dict]] = defaultdict(list)
    for r in reqs:
        if r["kind"] != "health":
            by[r["source"]].append(r)
    out = []
    for src, rs in sorted(by.items()):
        live = [r for r in rs if not r["cached"]]
        ok = [r for r in live if r["ok"]]
        out.append({"source": src, "requests": len(rs), "live_requests": len(live), "cache_hits": len(rs) - len(live),
                    "succeeded": len(ok), "failed": len(live) - len(ok),
                    "avg_duration_ms": round(sum(r["duration_ms"] or 0 for r in live) / len(live), 1) if live else None,
                    "last_success": next((r["ts"] for r in rs if r["ok"] and not r["cached"]), None),
                    "last_failure": next((r["ts"] for r in rs if not r["ok"]), None),
                    "last_error": next((r["error"] for r in rs if not r["ok"]), None)})
    return out


@router.get("/api/admin/data-sources")
def admin_data_sources(live: bool = False, admin: dict = Depends(require_admin), ctx: AppContext = Depends(ctx_dep)):
    reqs = ctx.repo.list_data_requests(5000)
    return {"status": _status(ctx) if live else None, "requests": _request_stats(reqs), "cache": _cache_stats(ctx),
            "recent_failures": [r for r in reqs if not r["ok"]][:25], "attribution": ATTRIBUTION}


@router.get("/api/admin/geographic-usage")
def admin_geo_usage(admin: dict = Depends(require_admin), ctx: AppContext = Depends(ctx_dep)):
    sims = ctx.repo.all_simulations()
    real = [s for s in sims if s["config"].get("mode") == "real"]
    routes_ = [s for s in sims if s["config"].get("mode") == "route"]
    synth = [s for s in sims if s["config"].get("mode") not in ("real", "route")]
    regions: dict[str, dict] = {}
    for s in real:
        c = s["config"]["simulation"]
        reg = Region(**c["region"])
        key = reg.region_id
        e = regions.setdefault(key, {"region_id": key, "label": (c.get("location") or {}).get("name") or reg.label,
                                     "centroid": [round(x, 5) for x in reg.centroid], "kind": reg.kind,
                                     "area_km2": round(reg.area_km2, 2), "runs": 0, "last_run": None,
                                     "weather_modes": Counter()})
        e["runs"] += 1
        e["last_run"] = max(e["last_run"] or "", s["created_at"])
        e["weather_modes"][c.get("weather_mode")] += 1
    reqs = ctx.repo.list_data_requests(5000)
    stats = _request_stats(reqs)
    def total(prefix):
        rs = [r for r in stats if r["source"].startswith(prefix)]
        return {"requests": sum(r["live_requests"] for r in rs), "failures": sum(r["failed"] for r in rs),
                "cache_hits": sum(r["cache_hits"] for r in rs)}
    freshness = {r["source"]: r["last_success"] for r in stats}
    return {
        "runs": {"total": len(sims), "real_world": len(real), "synthetic": len(synth), "route_analyses": len(routes_),
                 "real_completed": sum(s["status"] == "COMPLETED" for s in real),
                 "real_failed": sum(s["status"] == "FAILED" for s in real)},
        "weather_requests": total("open-meteo-forecast") | {"archive": total("open-meteo-archive")},
        "road_requests": total("overpass"), "routing_requests": total("osrm"), "geocoding_requests": total("nominatim") | {"fallback": total("open-meteo-geocoding")},
        "elevation_requests": total("open-meteo-elevation"),
        "regions": sorted(({**r, "weather_modes": dict(r["weather_modes"])} for r in regions.values()),
                          key=lambda r: -r["runs"]),
        "data_source_distribution": {"real_world_runs_by_weather_mode": dict(Counter(s["config"]["simulation"].get("weather_mode") for s in real)),
                                     "synthetic_runs": len(synth)},
        "freshness": freshness,
        "failed_retrieval_jobs": [{k: s.get(k) for k in ("id", "scenario_name", "created_at", "error", "user_id")}
                                  for s in real if s["status"] == "FAILED"][-25:],
    }
