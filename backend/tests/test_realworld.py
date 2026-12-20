"""Real-world mode: regions, OSM graph, Open-Meteo parsing, providers (mocked transport), engine, API."""
import json
import time
from pathlib import Path
from urllib.parse import parse_qs

import httpx
import numpy as np
import pytest

from src.geo import providers as prov
from src.geo.geodesy import LocalFrame, haversine_m, polyline_length_m
from src.geo.providers import DataCache, ProviderError, Providers
from src.geo.regions import Region, overpass_query
from src.geo.roads import build_road_graph, parse_maxspeed
from src.geo.weather_data import assign_segments, parse_openmeteo
from src.simulation.realworld import RealWorldConfig, run_real
from src.storage.blobs import LocalBlobStore

FX = Path(__file__).parent / "fixtures"
ROADS = json.loads((FX / "overpass_connaught_place.json").read_text())
FORECAST = json.loads((FX / "openmeteo_forecast_delhi.json").read_text())
ARCHIVE = json.loads((FX / "openmeteo_archive_delhi_2025-12-28.json").read_text())
GEOCODE = json.loads((FX / "openmeteo_geocoding_shimla.json").read_text())
NOMINATIM = json.loads((FX / "nominatim_search_connaught.json").read_text())
CP = (28.6315, 77.2167)
REGION = Region(kind="circle", center=CP, radius_m=300, label="Connaught Place")


class FakeWeb:
    """Routes requests by host to recorded real responses. `fail` makes hosts return an error status."""

    def __init__(self):
        self.calls: list[str] = []
        self.fail: dict[str, int] = {}
        self.fail_times: dict[str, list[int]] = {}   # host -> statuses returned for the next N requests


    def __call__(self, request: httpx.Request) -> httpx.Response:
        host = request.url.host
        self.calls.append(host)
        if host in self.fail:
            return httpx.Response(self.fail[host], text="refused")
        if self.fail_times.get(host):
            return httpx.Response(self.fail_times[host].pop(0), text="slow down", headers={"Retry-After": "1"})
        q = parse_qs(request.url.query.decode())
        if host == "nominatim.openstreetmap.org":
            if request.url.path.endswith("/status"):
                return httpx.Response(200, json={"status": 0, "message": "OK"})
            return httpx.Response(200, json=NOMINATIM)
        if host == "geocoding-api.open-meteo.com":
            return httpx.Response(200, json=GEOCODE)
        if "overpass" in request.url.path or "interpreter" in request.url.path:
            return httpx.Response(200, json=ROADS)
        if request.url.path == "/v1/elevation":
            # NOT real elevation: a deterministic test surface so the adjustment code path runs.
            lats = [float(x) for x in q["latitude"][0].split(",")]
            return httpx.Response(200, json={"elevation": [215.0 + (lat - 28.63) * 1000 for lat in lats]})
        if host == "archive-api.open-meteo.com":
            return httpx.Response(200, json=ARCHIVE[: len(q["latitude"][0].split(","))])
        if host == "api.open-meteo.com" and request.url.path == "/v1/forecast":
            if "current" in q and q["current"] == ["temperature_2m"]:
                return httpx.Response(200, json={"current": {"temperature_2m": 26.1}})
            return httpx.Response(200, json=FORECAST[: len(q["latitude"][0].split(","))])
        return httpx.Response(404, text="unrouted")


@pytest.fixture()
def web(monkeypatch):
    w = FakeWeb()
    monkeypatch.setattr(prov, "RETRY_DELAYS_S", (0.0, 0.0))
    prov.set_transport(httpx.MockTransport(w))
    monkeypatch.setattr(prov, "NOMINATIM_MIN_INTERVAL_S", 0.05)
    yield w
    prov.set_transport(None)


@pytest.fixture()
def providers(tmp_path, web):
    log: list[dict] = []
    return Providers(DataCache(LocalBlobStore(tmp_path / "blobs")), record=log.append), log


# ------------------------------------------------------------------ geodesy & regions
def test_haversine_and_projection():
    assert float(haversine_m(28.0, 77.0, 29.0, 77.0)) == pytest.approx(111_195, rel=1e-3)
    f = LocalFrame(*CP)
    x, y = f.to_xy(28.6415, 77.2267)
    assert float(np.hypot(x, y)) == pytest.approx(float(haversine_m(*CP, 28.6415, 77.2267)), rel=2e-3)
    lat, lon = f.to_latlon(x, y)
    assert float(lat) == pytest.approx(28.6415) and float(lon) == pytest.approx(77.2267)


def test_region_validation_and_filters():
    assert REGION.area_km2 == pytest.approx(0.2827, rel=1e-3)
    assert "(around:300,28.631500,77.216700)" in overpass_query(REGION, ["primary"])
    rect = Region(kind="rectangle", bbox=(28.62, 77.20, 28.64, 77.23))
    assert rect.overpass_filter().startswith("(28.62") and rect.contains(28.63, 77.21)
    poly = Region(kind="polygon", polygon=[(28.62, 77.20), (28.64, 77.20), (28.64, 77.23)])
    assert 'poly:"28.620000 77.200000' in poly.overpass_filter()
    with pytest.raises(ValueError):
        Region(kind="circle", center=CP, radius_m=12_000)       # 452 km² > limit
    with pytest.raises(ValueError):
        Region(kind="polygon", polygon=[(0, 0), (1, 1), (0, 1), (1, 0)])  # bow-tie
    with pytest.raises(ValueError):
        Region(kind="rectangle", bbox=(28.64, 77.2, 28.62, 77.3))
    assert REGION.region_id == Region(kind="circle", center=CP, radius_m=300, label="x").region_id


# ------------------------------------------------------------------ road graph from real OSM data
def test_real_road_graph_topology_and_lengths():
    g = build_road_graph(ROADS["elements"], REGION)
    assert g.stats["segments"] == 28 and g.stats["connected_components"] == 1
    assert g.stats["intersections"] >= 8
    ids = [s.segment_id for s in g.segments]
    assert len(set(ids)) == len(ids) and all(i.startswith("W") for i in ids)
    assert ids == [s.segment_id for s in build_road_graph(ROADS["elements"], REGION).segments]  # stable
    # coordinates preserved exactly
    first_way = ROADS["elements"][0]
    assert g.segments[0].coords[0] in [(p["lat"], p["lon"]) for p in first_way["geometry"]]
    # pieces of a fully-inside way add up to its geodesic length
    w = next(e for e in ROADS["elements"] if all(REGION.contains(p["lat"], p["lon"]) for p in e["geometry"])
             and len(e["geometry"]) > 10)
    full = polyline_length_m([(p["lat"], p["lon"]) for p in w["geometry"]])
    parts = sum(s.length_m for s in g.segments if s.osm_id == w["id"])
    assert parts == pytest.approx(full, rel=1e-9)
    # missing tags stay unavailable
    unnamed = next(s for s in g.segments if s.osm_id == 31056641)
    assert unnamed.attrs["road_name"] is None and unnamed.attrs["maxspeed_kmh"] is None and unnamed.attrs["surface"] is None
    named = next(s for s in g.segments if s.osm_id == 24583330)
    assert named.attrs["road_name"] == "Baba Kharak Singh Marg" and named.attrs["surface"] == "asphalt"


def test_node_id_intersections_and_limits():
    els = [
        {"type": "way", "id": 1, "nodes": [10, 11, 12], "tags": {"highway": "primary", "maxspeed": "30 mph"},
         "geometry": [{"lat": 28.6310, "lon": 77.2160}, {"lat": 28.6315, "lon": 77.2167}, {"lat": 28.6320, "lon": 77.2174}]},
        {"type": "way", "id": 2, "nodes": [20, 11, 21], "tags": {"highway": "secondary"},
         "geometry": [{"lat": 28.6310, "lon": 77.2174}, {"lat": 28.6315, "lon": 77.2167}, {"lat": 28.6320, "lon": 77.2160}]},
    ]
    g = build_road_graph(els, REGION)
    assert g.stats["segments"] == 4 and g.stats["node_matching"] == "osm node id"
    assert sum(1 for n in g.graph.nodes if g.graph.degree(n) == 4) == 1
    assert next(s for s in g.segments if s.osm_id == 1).attrs["maxspeed_kmh"] == pytest.approx(48.3)
    assert parse_maxspeed("IN:urban") is None and parse_maxspeed("50") == 50
    with pytest.raises(ValueError):
        build_road_graph(ROADS["elements"], REGION, max_segments=10)
    with pytest.raises(ValueError):
        build_road_graph([], REGION)


# ------------------------------------------------------------------ weather parsing
def test_openmeteo_parsing_units_timezone_and_missing():
    ds = parse_openmeteo({"mode": "forecast", "source": "open-meteo-forecast", "endpoint": "x",
                          "retrieved_at": "2026-12-19T08:31:00+00:00", "locations": FORECAST}, [CP, (28.70, 77.10)])
    assert len(ds.grid) == 2 and ds.timezone == "Asia/Kolkata" and ds.utc_offset_s == 19800
    assert ds.units["wind_speed_10m"] == "m/s" and ds.units["snowfall"] == "cm"
    assert ds.times_utc[1].isoformat() == "2026-12-19T08:30:00+00:00"   # 14:00 IST
    assert ds.hourly["temperature_2m"][0, 1] == 18.7 and ds.current[0]["visibility"] == 7540.0
    arch = parse_openmeteo({"mode": "historical", "source": "open-meteo-archive", "endpoint": "x",
                            "retrieved_at": "t", "locations": ARCHIVE}, [CP, (28.70, 77.10)])
    assert "visibility" in arch.missing and arch.units["visibility"] == "unavailable"
    assert "HISTORICAL REANALYSIS" in arch.provenance()["data_type"]
    idx, _, method = assign_segments([CP, (28.71, 77.06)], arch)
    assert idx == [0, 1] and "nearest provider grid cell" in method
    one = parse_openmeteo({"mode": "historical", "source": "a", "endpoint": "x", "retrieved_at": "t",
                           "locations": ARCHIVE[:1]}, [CP])
    assert "single provider grid cell" in assign_segments([CP, (28.64, 77.22)], one)[2]


# ------------------------------------------------------------------ providers (mock transport, real payloads)
def test_search_uses_nominatim_then_cache(providers, web):
    p, log = providers
    r = p.search("Connaught Place, New Delhi")
    assert r["source"] == "nominatim" and r["results"][0]["country"] == "India" and r["_cache"]["hit"] is False
    n = len(web.calls)
    r2 = p.search("connaught   place, new delhi")
    assert r2["_cache"]["hit"] is True and len(web.calls) == n
    assert any(e["cached"] for e in log) and all("User-Agent" not in str(e) for e in log)


def test_search_falls_back_when_nominatim_refuses(providers, web):
    p, _ = providers
    web.fail["nominatim.openstreetmap.org"] = 403
    r = p.search("Shimla")
    assert r["source"] == "open-meteo-geocoding" and "Nominatim unavailable" in r["fallback_reason"]
    assert r["results"][0]["region"] == "Himachal Pradesh" and r["results"][0]["lat"] == pytest.approx(31.10442)


def test_nominatim_rate_limit_is_global(providers, web, monkeypatch):
    monkeypatch.setattr(prov, "NOMINATIM_MIN_INTERVAL_S", 0.3)
    p, _ = providers
    t0 = time.monotonic()
    p.search("first query")
    p.search("second query")
    assert time.monotonic() - t0 >= 0.3


def test_overpass_fallback_endpoint_and_total_failure(providers, web):
    p, log = providers
    web.fail["overpass-api.de"] = 504
    r = p.overpass(overpass_query(REGION, ["secondary"]), REGION.region_id, ["secondary"])
    assert "mail.ru" in r["endpoint"] and len(r["elements"]) == 23
    failures = [e for e in log if not e["ok"]]
    assert failures and failures[0]["source"] == "overpass"
    for h in ("overpass-api.de", "maps.mail.ru", "overpass.kumi.systems"):
        web.fail[h] = 503
    with pytest.raises(ProviderError):
        p.overpass(overpass_query(REGION, ["tertiary"]), REGION.region_id, ["tertiary"])
    # the earlier successful response is still available as an explicit stale fallback
    assert p.stale("roads", {"region_id": REGION.region_id, "classes": ["secondary"], "v": 2}) is not None


def test_weather_failure_raises_not_fakes(providers, web):
    p, _ = providers
    web.fail["api.open-meteo.com"] = 503
    with pytest.raises(ProviderError):
        p.weather("forecast", [CP])


# ------------------------------------------------------------------ engine on real data
def _inputs(elev=None, locs=None, mode="historical"):
    return {"roads": {"source": "overpass", "endpoint": "fixture", "osm_base": ROADS["osm3s"]["timestamp_osm_base"],
                      "elements": ROADS["elements"]},
            "elevation": {"values": elev, "error": None if elev else "unavailable in test"},
            "weather": {"mode": mode, "source": "open-meteo-archive", "endpoint": "fixture",
                        "retrieved_at": "2026-12-19T09:00:00+00:00", "locations": locs or ARCHIVE[:1]},
            "weather_points": [list(CP)]}


def _cfg(**kw):
    base = dict(region=REGION, weather_mode="historical", start_date="2025-12-28", start_hour=0, duration_h=12,
                location={"name": "Connaught Place"})
    return RealWorldConfig(**{**base, **kw})


def test_real_weather_drives_model_and_is_labelled():
    r = run_real(_cfg(), _inputs())
    temp = np.array(r["series"]["temperature_c"])
    assert temp[0, 0] == 12.8 and temp[6 * 7, 0] == 9.2       # provider values at 00:00 and 07:00 local
    assert temp[3, 0] == pytest.approx((12.8 + 11.9) / 2, abs=1e-9)  # 00:30 linear interpolation
    fog = np.array(r["series"]["fog"])
    assert fog[0].max() == 0.0                                  # no visibility obs → no invented initial fog
    assert fog[6 * 7].mean() > 0.15                             # RH 100 %, T = Td at 07:00
    assert fog[-1].mean() < 0.01                                # RH 56 % at noon → dissipated
    assert r["series_provenance"]["fog"] == "MODELLED" and r["series_provenance"]["temperature_c"].startswith("REAL")
    assert any("not observations" in a for a in r["assumptions"])
    seg = r["network"]["segments"][0]
    assert seg["osm_id"] and seg["latlon"] and seg["speed_source"].startswith("ASSUMED")
    assert seg["elevation_source"] == "unavailable" and r["geo"]["road_data"]["stats"]["segments"] == 28
    assert r["weather"]["provenance"]["source"] == "Open-Meteo"


def test_real_run_reproducible_and_elevation_adjustment():
    a, b = run_real(_cfg(), _inputs()), run_real(_cfg(), _inputs())
    assert a["series"] == b["series"]
    n = 28
    elev = []
    for i in range(n):
        elev += [210.0 + i, 260.0 + i, 212.0 + i]   # test surface, not real elevation
    r = run_real(_cfg(), _inputs(elev))
    assert any("elevation adjustment" in x for x in r["assumptions"])
    t = np.array(r["series"]["temperature_c"])[0]
    assert t[0] == pytest.approx(12.8 - 6.5 * (260.0 - 217.0) / 1000, abs=0.006)  # series rounded to 0.01
    off = run_real(_cfg(model={"elevation_adjustment": False}), _inputs(elev))
    assert np.array(off["series"]["temperature_c"])[0, 0] == 12.8


def test_missing_core_weather_is_an_error_not_a_guess():
    locs = json.loads(json.dumps(ARCHIVE[:1]))
    locs[0]["hourly"]["dew_point_2m"] = [None] * 24
    locs[0]["hourly"]["relative_humidity_2m"] = [None] * 24
    with pytest.raises(ValueError, match="dew point nor relative humidity"):
        run_real(_cfg(), _inputs(locs=locs))
    with pytest.raises(ValueError, match="not covered"):
        run_real(_cfg(duration_h=30), _inputs())
    # derived dew point is labelled
    locs2 = json.loads(json.dumps(ARCHIVE[:1]))
    locs2[0]["hourly"]["dew_point_2m"] = [None] * 24
    r = run_real(_cfg(), _inputs(locs=locs2))
    assert any("derived" in a for a in r["assumptions"])


def test_historical_dates_validated():
    with pytest.raises(ValueError):
        RealWorldConfig(region=REGION, weather_mode="historical", start_date="2999-01-01")
    with pytest.raises(ValueError):
        RealWorldConfig(region=REGION, weather_mode="historical")
    assert _cfg().end_date == "2025-12-28"


# ------------------------------------------------------------------ API end to end (mocked providers)
def test_real_world_api_flow(app_ctx, user_client, admin_client, web):
    r = user_client.get("/api/geo/search", params={"q": "Connaught Place"})
    assert r.status_code == 200 and r.json()["results"][0]["lat"] == 28.6315
    reg = user_client.post("/api/geo/region", json=REGION.model_dump(mode="json")).json()
    assert reg["area_km2"] == pytest.approx(0.283, abs=1e-3)
    net = user_client.get("/api/geo/road-network", params={"region_id": reg["region_id"],
                                                          "classes": "primary,secondary,tertiary"})
    assert net.status_code == 200, net.text
    body = net.json()
    assert body["network"]["stats"]["segments"] == 28 and "ODbL" in body["retrieval"]["licence"]
    sid0 = body["network"]["segments"][0]["segment_id"]
    seg = user_client.get(f"/api/geo/road-segment/{sid0}", params={"region_id": reg["region_id"],
                                                                     "classes": "primary,secondary,tertiary"})
    assert seg.status_code == 200 and seg.json()["osm_url"].startswith("https://www.openstreetmap.org/way/")
    fc = user_client.get("/api/weather/forecast", params={"lat": CP[0], "lon": CP[1], "hours": 3}).json()
    assert fc["provenance"]["source"] == "Open-Meteo" and "FORECAST" in fc["provenance"]["data_type"]
    hist = user_client.get("/api/weather/historical", params={"lat": CP[0], "lon": CP[1], "start_date": "2025-12-28",
                                                              "end_date": "2025-12-28"}).json()
    assert len(hist["times_local"]) == 24 and "visibility" in hist["provenance"]["missing_variables"]
    sim = user_client.post("/api/real-world/simulations", json={
        "region": REGION.model_dump(mode="json"), "location": {"name": "Connaught Place, New Delhi"},
        "road_classes": ["primary", "secondary", "tertiary"], "weather_mode": "historical",
        "start_date": "2025-12-28", "start_hour": 0, "duration_h": 12, "resource_budget": 30, "optimizer": "both"})
    assert sim.status_code == 202, sim.text
    sid = sim.json()["id"]
    rec = user_client.get(f"/api/real-world/simulations/{sid}").json()
    assert rec["status"] == "COMPLETED", rec.get("error")
    res = user_client.get(f"/api/real-world/simulations/{sid}/results").json()
    runs = res["optimization"]["runs"]
    assert runs["milp"]["status"] == "optimal" and runs["milp"]["resource_cost"] <= 30
    real_ids = {s["segment_id"] for s in res["result"]["network"]["segments"]}
    assert {a["segment_id"] for a in runs["milp"]["assignments"]} <= real_ids
    assert user_client.get(f"/api/real-world/simulations/{sid}/weather").json()["provenance"]["mode"] == "historical"
    assert len(user_client.get(f"/api/real-world/simulations/{sid}/roads").json()["segments"]) == 28
    # snapshot of inputs stored for reproducibility
    assert app_ctx[1].blobs.exists(f"simulations/{sid}/inputs.json")
    csv_text = user_client.get(f"/api/simulations/{sid}/export", params={"format": "csv_risk"}).text
    assert "road_name" in csv_text and "Baba Kharak Singh Marg" in csv_text
    summ = json.loads(user_client.get(f"/api/simulations/{sid}/export", params={"format": "json"}).content)
    assert summ["mode"] == "real" and summ["weather_provenance"]["source"] == "Open-Meteo"
    assert user_client.get(f"/api/simulations/{sid}/export", params={"format": "pdf"}).content[:4] == b"%PDF"
    # admin views reflect real requests
    usage = admin_client.get("/api/admin/geographic-usage").json()
    assert usage["runs"]["real_world"] == 1 and usage["regions"][0]["runs"] == 1
    ds = admin_client.get("/api/admin/data-sources").json()
    assert any(s["source"] == "overpass" and s["succeeded"] >= 1 for s in ds["requests"])
    assert ds["cache"]["roads"]["entries"] >= 1
    meta = user_client.get("/api/data-sources/metadata").json()
    assert {s["id"] for s in meta["sources"]} >= {"google_maps", "openstreetmap", "nominatim", "open_meteo"}


def test_real_world_failures_are_reported(app_ctx, user_client, admin_client, web):
    for h in ("overpass-api.de", "maps.mail.ru", "overpass.kumi.systems"):
        web.fail[h] = 503
    web.fail["api.open-meteo.com"] = 503
    reg = user_client.post("/api/geo/region", json=REGION.model_dump(mode="json")).json()
    r = user_client.get("/api/geo/road-network", params={"region_id": reg["region_id"]})
    assert r.status_code == 503 and "No road network was fabricated" in r.json()["error"]["message"]
    w = user_client.get("/api/weather/forecast", params={"lat": CP[0], "lon": CP[1]})
    assert w.status_code == 503 and "No values were substituted" in w.json()["error"]["message"]
    sid = user_client.post("/api/real-world/simulations", json={
        "region": REGION.model_dump(mode="json"), "weather_mode": "forecast", "duration_h": 2}).json()["id"]
    rec = user_client.get(f"/api/simulations/{sid}").json()
    assert rec["status"] == "FAILED" and rec["error"].startswith("Data retrieval failed (overpass)")
    assert user_client.get(f"/api/simulations/{sid}/results").status_code == 409
    usage = admin_client.get("/api/admin/geographic-usage").json()
    assert usage["runs"]["real_failed"] == 1 and usage["failed_retrieval_jobs"][0]["id"] == sid
    assert admin_client.get("/api/admin/data-sources").json()["recent_failures"]


def test_forecast_mode_window(app_ctx, user_client, web):
    sim = user_client.post("/api/real-world/simulations", json={
        "region": REGION.model_dump(mode="json"), "weather_mode": "forecast", "duration_h": 2,
        "road_classes": ["secondary", "tertiary"]})
    rec = user_client.get(f"/api/simulations/{sim.json()['id']}").json()
    assert rec["status"] == "COMPLETED", rec.get("error")
    res = user_client.get(f"/api/simulations/{rec['id']}/results").json()["result"]
    assert res["weather"]["start_time_local"] == "2026-12-19T14:00"
    assert any("Open-Meteo model visibility" in a for a in res["assumptions"])
    # 7540 m provider visibility → small but non-zero initial fog, and it is labelled as model-initialised
    assert 0 < np.array(res["series"]["fog"])[0].max() < 0.01


def test_user_isolation_for_real_world(app_ctx, user_client, web):
    from fastapi.testclient import TestClient

    sid = user_client.post("/api/real-world/simulations", json={
        "region": REGION.model_dump(mode="json"), "weather_mode": "historical", "start_date": "2025-12-28",
        "duration_h": 4}).json()["id"]
    other = TestClient(app_ctx[0])
    other.post("/api/auth/register", json={"email": "z@example.org", "name": "Z", "password": "OtherPass123"})
    for path in (f"/api/real-world/simulations/{sid}", f"/api/real-world/simulations/{sid}/results",
                 f"/api/real-world/simulations/{sid}/roads"):
        assert other.get(path).status_code == 404
    assert other.get("/api/admin/data-sources").status_code == 403


def test_open_meteo_rate_limit_is_retried(web, tmp_path, monkeypatch):
    from src.storage.blobs import LocalBlobStore
    p = Providers(DataCache(LocalBlobStore(tmp_path)))
    slept: list[float] = []
    monkeypatch.setattr(prov.time, "sleep", lambda s: slept.append(s))
    web.fail_times["api.open-meteo.com"] = [429, 503]
    out = p.weather("forecast", [CP], forecast_hours=3)
    assert out["locations"] and web.calls.count("api.open-meteo.com") == 3
    assert len(slept) == 2 and slept[0] >= 1          # Retry-After honoured
    web.fail_times["archive-api.open-meteo.com"] = [429, 429, 429]
    with pytest.raises(ProviderError) as e:
        p.weather("historical", [CP], start_date="2025-12-28", end_date="2025-12-28")
    assert e.value.status == 429 and "after 3 attempts" in e.value.message
    web.fail["api.open-meteo.com"] = 400               # a client error is not retried
    n = web.calls.count("api.open-meteo.com")
    with pytest.raises(ProviderError):
        p.weather("forecast", [(1.0, 1.0)], forecast_hours=3)
    assert web.calls.count("api.open-meteo.com") == n + 1


def test_weather_preview_is_reused_by_the_run(web, user_client):
    body = {"region": REGION.model_dump(mode="json"), "location": {"name": "Connaught Place"},
            "road_classes": ["primary", "secondary", "tertiary"], "weather_mode": "historical",
            "start_date": "2025-12-28", "start_hour": 0, "duration_h": 6, "resource_budget": 20, "optimizer": "greedy"}
    pv = user_client.post("/api/real-world/weather-preview", json=body)
    assert pv.status_code == 200, pv.text
    assert pv.json()["provenance"]["mode"] == "historical"
    before = web.calls.count("archive-api.open-meteo.com")
    sid = user_client.post("/api/real-world/simulations", json=body).json()["id"]
    assert user_client.get(f"/api/real-world/simulations/{sid}").json()["status"] == "COMPLETED"
    assert web.calls.count("archive-api.open-meteo.com") == before   # served from the cache
