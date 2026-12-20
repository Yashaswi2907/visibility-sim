"""Route finder: real OSRM alternatives (recorded), shared engine, arrival-time risk, aggregation and ranking.

Weather along long routes is TEST DATA built from the recorded Open-Meteo archive day for Delhi
(2025-12-28), repeated for each requested day and point; `self.humid` can push one region's humidity up
to create a fog difference. It exists only to exercise the code paths; it is not real weather."""
import copy
import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qs

import httpx
import pytest

from src.geo import providers as prov
from src.geo.providers import DataCache, ProviderError, Providers
from src.geo.routing import _norm_osrm, get_routes
from src.risk.scoring import RiskThresholds, RiskWeights
from src.simulation.realworld import RealModelParams
from src.simulation.route_analysis import (PlacePoint, RouteAnalysisRequest, RouteSettings, analyze_routes, explain,
                                           resolve_departure, route_advice, sample_weather_points, segment_route)
from src.storage.blobs import LocalBlobStore

FX = Path(__file__).parent / "fixtures"
OSRM_DS = json.loads((FX / "osrm_delhi_shimla.json").read_text())
OSRM_CS = json.loads((FX / "osrm_chandigarh_shimla.json").read_text())
ARCHIVE = json.loads((FX / "openmeteo_archive_delhi_2025-12-28.json").read_text())[0]
DELHI = PlacePoint(name="Delhi", lat=28.6139, lon=77.2090)
SHIMLA = PlacePoint(name="Shimla", lat=31.1048, lon=77.1734)
CHD = PlacePoint(name="Chandigarh", lat=30.7333, lon=76.7794)


class RouteWeb:
    def __init__(self):
        self.calls: list[str] = []
        self.fail: dict[str, int] = {}
        self.humid = None   # predicate(lat, lon) -> True where the air is made saturated and calm (TEST DATA)
        self.osrm_body = None
        self.dry_base = False   # TEST DATA: make every point dry except the humid predicate

    def _day(self, lat, lon, days):
        h = ARCHIVE["hourly"]
        out = {k: [] for k in h}
        for d in days:
            for i, t in enumerate(h["time"]):
                out["time"].append(f"{d}T{t[11:]}")
                for k in h:
                    if k == "time":
                        continue
                    v = h[k][i]
                    if self.dry_base and not (self.humid and self.humid(lat, lon)):
                        if k == "relative_humidity_2m":
                            v = min(v, 55)
                        if k == "dew_point_2m":
                            v = h["temperature_2m"][i] - 9
                    elif self.humid and self.humid(lat, lon):
                        if k == "relative_humidity_2m":
                            v = 100
                        if k == "dew_point_2m":
                            v = h["temperature_2m"][i]
                        if k == "wind_speed_10m":
                            v = 0.3
                    out[k].append(v)
        loc = copy.deepcopy({k: v for k, v in ARCHIVE.items() if k != "hourly"})
        loc.update(latitude=round(lat, 3), longitude=round(lon, 3), elevation=200.0 + (lat - 28.6) * 400, hourly=out)
        return loc

    def __call__(self, request: httpx.Request) -> httpx.Response:
        host = request.url.host
        self.calls.append(host)
        if host in self.fail:
            return httpx.Response(self.fail[host], text="refused")
        q = parse_qs(request.url.query.decode())
        if host == "router.project-osrm.org":
            path = request.url.path
            if self.osrm_body is not None:
                return httpx.Response(200, json=self.osrm_body)
            return httpx.Response(200, json=OSRM_CS if "76.7794" in path else OSRM_DS)
        if host == "photon.komoot.io":
            return httpx.Response(200, json={"features": [{"geometry": {"coordinates": [77.1734, 31.1048]},
                                                           "properties": {"name": "Shimla", "state": "Himachal Pradesh", "country": "India", "osm_value": "city"}}]})
        if request.url.path == "/v1/elevation":
            lats = [float(x) for x in q["latitude"][0].split(",")]
            return httpx.Response(200, json={"elevation": [200 + (la - 28.6) * 400 for la in lats]})  # TEST surface
        if host == "archive-api.open-meteo.com":
            lats = [float(x) for x in q["latitude"][0].split(",")]
            lons = [float(x) for x in q["longitude"][0].split(",")]
            d0, d1 = date.fromisoformat(q["start_date"][0]), date.fromisoformat(q["end_date"][0])
            days = [(d0 + timedelta(days=i)).isoformat() for i in range((d1 - d0).days + 1)]
            return httpx.Response(200, json=[self._day(a, b, days) for a, b in zip(lats, lons)])
        return httpx.Response(404, text="unrouted")


@pytest.fixture()
def rweb(monkeypatch):
    w = RouteWeb()
    monkeypatch.setattr(prov, "RETRY_DELAYS_S", (0.0, 0.0))
    prov.set_transport(httpx.MockTransport(w))
    yield w
    prov.set_transport(None)


def P(tmp_path):
    return Providers(DataCache(LocalBlobStore(tmp_path)))


def test_osrm_normalisation_and_segmentation():
    routes = _norm_osrm(OSRM_DS)
    assert len(routes) == 2 and routes[0]["distance_m"] == 385536.9 and routes[1]["duration_s"] == 19385
    assert routes[0]["coords"][0] == pytest.approx((28.61393, 77.20877)) and routes[0]["coords"][-1] == pytest.approx((31.10491, 77.17343))
    segs = segment_route(routes[0], 5.0)
    assert 60 <= len(segs) <= 120
    assert segs[0].coords[0] == pytest.approx(routes[0]["coords"][0]) and segs[-1].coords[-1] == pytest.approx(routes[0]["coords"][-1])
    assert segs[-1].eta_h < routes[0]["duration_s"] / 3600 and segs[1].eta_h > segs[0].eta_h   # monotonic arrival times
    assert all(s.speed_kmh and 10 < s.speed_kmh < 200 for s in segs)
    # steps give names to segments (hand-written step table, documented OSRM format)
    r = {"distance_m": 2000.0, "duration_s": 120.0, "coords": [(30.0, 77.0), (30.009, 77.0), (30.018, 77.0)],
         "steps": [{"name": "Mall Road", "ref": None, "distance_m": 1000.0, "duration_s": 100.0, "coords": []},
                   {"name": "", "ref": "NH5", "distance_m": 1000.0, "duration_s": 20.0, "coords": []}]}
    s2 = segment_route(r, 1.0)
    assert [x.name or x.ref for x in s2] == ["Mall Road", "NH5"] and s2[0].eta_h > 0.012 and s2[1].speed_kmh > s2[0].speed_kmh


def test_weather_points_cover_every_route():
    routes = _norm_osrm(OSRM_DS)
    pts = sample_weather_points(routes, 15, 60)
    assert 10 < len(pts) <= 60
    few = sample_weather_points(routes, 15, 8)
    assert len(few) <= 8                                         # spacing grows to respect the cap


def test_departure_resolution():
    assert resolve_departure("now")["mode"] == "forecast"
    assert resolve_departure("2025-12-28T02:00")["mode"] == "historical"
    with pytest.raises(ValueError, match="last two days"):
        resolve_departure((datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=1)).strftime("%Y-%m-%dT%H:00"))
    with pytest.raises(ValueError, match="4 days"):
        resolve_departure((datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(days=8)).strftime("%Y-%m-%dT%H:00"))


def _run(tmp_path, origin=DELHI, dest=SHIMLA, dep="2025-12-28T03:00", rs=None):
    return analyze_routes(RouteAnalysisRequest(origin=origin, destination=dest, departure=dep), P(tmp_path),
                          RealModelParams(), rs or RouteSettings(), RiskThresholds(), RiskWeights())


def test_full_analysis_ranks_real_alternatives(rweb, tmp_path):
    stages = []
    res, fulls = analyze_routes(RouteAnalysisRequest(origin=DELHI, destination=SHIMLA, departure="2025-12-28T03:00"),
                                P(tmp_path), RealModelParams(), RouteSettings(), RiskThresholds(), RiskWeights(),
                                progress=lambda s, d: stages.append(s))
    assert stages == sorted(stages) and stages[-1] == 5          # stages only move forward
    assert res["routing"]["alternatives_returned"] == 2 and len(res["routes"]) == 2
    assert all(r["evaluated"] for r in res["routes"]) and len(fulls) == 2 and fulls[0]["mode"] == "real"
    best = next(r for r in res["routes"] if r["index"] == res["recommended"])
    other = next(r for r in res["routes"] if r["index"] != res["recommended"])
    assert best["score"] < other["score"] + RouteSettings().tie_margin and best["rank"] == 1 and other["rank"] == 2
    if abs(best["score"] - other["score"]) < RouteSettings().tie_margin:
        assert best["duration_s"] <= other["duration_s"]        # equal risk: the faster route leads
    assert best["distance_m"] in (385537, 401227)                 # provider values unchanged
    for r in res["routes"]:
        m = r["metrics"]
        L = sum(s["length_m"] for s in r["segments"])
        assert m["mean_risk"] == pytest.approx(sum(s["length_m"] * s["risk"] for s in r["segments"]) / L, abs=0.06)
        assert m["max_risk"] == max(s["risk"] for s in r["segments"])
        assert r["score"] >= m["mean_risk"] - 1e-9
        assert all(s["eta_local"] >= res["departure_local"][:16] for s in r["segments"])
        assert 1 <= len(r["advice"]) <= 3
    assert res["explanation"] and "Route" in res["explanation"]


def test_fog_band_changes_the_ranking(rweb, tmp_path):
    """Route B detours west of route A between Panipat and Chandigarh. Make only that western band saturated and
    calm (TEST DATA): route B's risk must rise and route A must be recommended; then do the same to route A's band
    and the recommendation must flip. The ranking follows the modelled conditions, not a fixed order."""
    west = lambda la, lo: 29.75 <= la <= 30.45 and lo < 76.82          # noqa: E731 - crossed only by route B
    east = lambda la, lo: 29.75 <= la <= 30.45 and lo > 76.93          # noqa: E731 - crossed only by route A
    rweb.dry_base = True
    base, _ = _run(tmp_path / "a")
    rweb.humid = west
    resw, _ = _run(tmp_path / "b")
    rweb.humid = east
    rese, _ = _run(tmp_path / "c")
    sb = {r["index"]: r["score"] for r in base["routes"]}
    sw = {r["index"]: r["score"] for r in resw["routes"]}
    se = {r["index"]: r["score"] for r in rese["routes"]}
    assert sw[1] > sb[1] + 1 and abs(sw[0] - sb[0]) < 1               # only route B worsened
    assert se[0] > sb[0] + 1                                           # only route A worsened
    assert resw["recommended"] == 0 and rese["recommended"] == 1
    b = next(r for r in resw["routes"] if r["index"] == 1)
    assert any(s["factor"] == "visibility" and s["visibility_m"] < 1000 for s in b["segments"])
    assert any(x["key"] in ("speed", "lights") for x in b["advice"])


def test_single_route_is_reported_honestly(rweb, tmp_path):
    res, _ = _run(tmp_path, origin=CHD)
    assert res["routing"]["alternatives_returned"] == 1 and res["single_route_note"]
    assert "Only one route" in res["explanation"]


def test_routing_failure_and_no_route(rweb, tmp_path):
    rweb.fail["router.project-osrm.org"] = 503
    with pytest.raises(ProviderError):
        get_routes(P(tmp_path), (DELHI.lat, DELHI.lon), (SHIMLA.lat, SHIMLA.lon))
    rweb.fail.clear()
    rweb.osrm_body = {"code": "NoRoute", "message": "Impossible route between points", "routes": []}
    with pytest.raises(ProviderError, match="NoRoute"):
        get_routes(P(tmp_path / "x"), (DELHI.lat, DELHI.lon), (SHIMLA.lat, SHIMLA.lon))


def test_unevaluated_route_is_never_recommended(rweb, tmp_path, monkeypatch):
    import src.simulation.route_analysis as ra
    real = ra.run_real
    calls = {"n": 0}

    def flaky(cfg, inputs, th, wt, **kw):
        calls["n"] += 1
        if calls["n"] == 1:
            raise ValueError("'wind_direction_10m' is unavailable from the provider")
        return real(cfg, inputs, th, wt, **kw)
    monkeypatch.setattr(ra, "run_real", flaky)
    res, fulls = _run(tmp_path)
    a = next(r for r in res["routes"] if r["index"] == 0)
    assert a["evaluated"] is False and "unavailable" in a["unevaluated_reason"] and "rank" not in a
    assert res["recommended"] == 1 and res["ranking"] == [1] and fulls[0] == {}


def test_explain_and_advice_use_actual_differences():
    th = RiskThresholds()
    a = {"name": "Route A", "score": 30, "metrics": {"high_km": 0, "mean_risk": 25, "max_risk": 40, "min_visibility_m": 5000}}
    b = {"name": "Route B", "score": 50, "metrics": {"high_km": 12.0, "mean_risk": 35, "max_risk": 70, "min_visibility_m": 120}}
    text, notes = explain([a, b], RouteSettings())
    assert "12.0 km less high-risk road" in text and "120 m" in text and not notes
    c = {**b, "name": "Route C", "score": 31, "duration_s": 9000}
    text, notes = explain([{**a, "duration_s": 8000}, c], RouteSettings())
    assert "about the same" in text and "fastest" in text
    d = {**b, "name": "Route D", "score": 32}
    text, notes = explain([a, {**b, "name": "Route B2", "score": 70}, d], RouteSettings())
    assert notes and "similar" in notes[0] and "less high-risk" in text
    calm = {"metrics": {"any_snowfall": False, "any_precip": False, "max_wind_ms": 2}, "windows": [],
            "segments": [{"factor": "geometry", "risk": 10, "visibility_m": 20000, "temperature_c": 12, "road_wetness": 0.1}]}
    assert [x["key"] for x in route_advice(calm, th)] == ["calm", "recheck"]
    snowy = {**calm, "metrics": {**calm["metrics"], "any_snowfall": True}}
    assert route_advice(snowy, th)[0]["key"] == "snow"


def test_route_api_flow(rweb, user_client, admin_client, app_ctx):
    body = {"origin": DELHI.model_dump(), "destination": SHIMLA.model_dump(), "departure": "2025-12-28T03:00"}
    r = user_client.post("/api/routes/analyze", json=body)
    assert r.status_code == 202, r.text
    sid = r.json()["id"]
    pr = user_client.get(f"/api/routes/{sid}/progress").json()
    assert pr["status"] == "COMPLETED" and pr["stage"] == 6 and pr["detail"]["routes_found"] == 2
    res = user_client.get(f"/api/routes/{sid}").json()
    assert res["kind"] == "route_analysis" and len(res["routes"]) == 2 and res["simulation"]["status"] == "COMPLETED"
    full = user_client.get(f"/api/routes/{sid}/route/0").json()
    assert full["result"]["mode"] == "real" and len(full["result"]["network"]["segments"]) == len(res["routes"][0]["segments"])
    pdf = user_client.get(f"/api/routes/{sid}/report")
    assert pdf.status_code == 200 and pdf.content[:4] == b"%PDF"
    csv_text = user_client.get(f"/api/routes/{sid}/export", params={"format": "csv"}).text
    assert csv_text.startswith("route,rank,segment") and "Route A" in csv_text
    hist = user_client.get("/api/simulations/history").json()["items"]
    assert hist[0]["config"]["mode"] == "route" and hist[0]["summary"]["recommended"] in ("Route A", "Route B")
    assert admin_client.get(f"/api/routes/{sid}").status_code == 200
    # trips: save the journey with this analysis, then re-check it
    t = user_client.post("/api/trips", json={"origin": DELHI.model_dump(), "destination": SHIMLA.model_dump(), "analysis_id": sid}).json()
    assert t["analyses"][0]["status"] == "COMPLETED" and t["analyses"][0]["recommended"]
    rc = user_client.post(f"/api/trips/{t['id']}/recheck", json={"departure": "2025-12-28T05:00"})
    assert rc.status_code == 202
    items = user_client.get("/api/trips").json()["items"]
    assert len(items[0]["analyses"]) == 2
    # validation
    bad = user_client.post("/api/routes/analyze", json={**body, "departure": (datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=1)).strftime("%Y-%m-%dT%H:00")})
    assert bad.status_code == 422 and "two days" in bad.json()["error"]["message"]
    sug = user_client.get("/api/geo/suggest", params={"q": "shiml"}).json()
    assert sug["source"] == "photon" and sug["results"][0]["name"] == "Shimla"


def test_route_job_failure_is_recorded(rweb, user_client):
    rweb.fail["router.project-osrm.org"] = 503
    body = {"origin": DELHI.model_dump(), "destination": SHIMLA.model_dump(), "departure": "2025-12-28T03:00"}
    sid = user_client.post("/api/routes/analyze", json=body).json()["id"]
    pr = user_client.get(f"/api/routes/{sid}/progress").json()
    assert pr["status"] == "FAILED" and "osrm" in pr["error"] and pr["stage"] == 0
    assert user_client.get(f"/api/routes/{sid}").status_code == 409
