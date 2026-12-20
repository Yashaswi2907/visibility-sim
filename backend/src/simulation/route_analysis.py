"""Winter-safe route finder: compare the route alternatives returned by the routing provider by modelled
winter risk.

Pipeline (each step uses real provider data, the shared fog/visibility/risk engine and no invented values):

  start + destination → routing provider (alternatives) → split each route into segments →
  weather points sampled along every route (Open-Meteo, one multi-location request) →
  elevation (Open-Meteo / Copernicus DEM, optional) → the SAME real-world engine as area checks
  (`run_real`) on each route as a chain graph → risk of each segment AT THE TIME THE TRAVELLER
  REACHES IT (departure + provider travel time) → route aggregation → ranking.

Route score (documented in docs/route_analysis.md; weights configurable by administrators):

  score = R̄  +  a_high · P_high  +  a_crit · P_crit  +  a_peak · max(0, R_max − θ_high)

  R̄      distance-weighted mean risk at arrival time (0–100)
  P_high  % of route length whose arrival-time risk is ≥ θ_high (high or critical)
  P_crit  % of route length whose arrival-time risk is ≥ θ_critical
  R_max   highest segment risk at arrival time

The mean alone could hide one very dangerous section, so high and critical sections and the single
worst section add penalties. Lower score = lower estimated winter-related risk. A route that could not
be evaluated is never ranked.
"""
from __future__ import annotations

import math
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Callable

import networkx as nx
import numpy as np
from pydantic import BaseModel, ConfigDict, Field

from ..geo.geodesy import LocalFrame, bearing_deg, haversine_m
from ..geo.providers import ProviderError, Providers
from ..geo.regions import Region
from ..geo.roads import RoadGraphGeo, RoadSegmentGeo
from ..geo.routing import get_routes
from ..geo.weather_data import parse_openmeteo
from ..risk.scoring import RiskThresholds, RiskWeights
from .realworld import ELEVATION_SOURCE, LocationInfo, RealModelParams, RealWorldConfig, run_real

Progress = Callable[[int, dict], None]
STAGES = ["Finding available routes", "Collecting weather information", "Examining road conditions",
          "Estimating fog and visibility", "Comparing winter-related risks", "Preparing your recommendation"]


class PlacePoint(BaseModel):
    model_config = ConfigDict(extra="ignore")
    name: str = Field(min_length=1, max_length=200)
    display_name: str | None = Field(None, max_length=400)
    lat: float = Field(ge=-85, le=85)
    lon: float = Field(ge=-180, le=180)
    source: str | None = None


class RouteSettings(BaseModel):
    """Administrator-configurable parameters (System Configuration → Model Settings)."""
    model_config = ConfigDict(extra="forbid")
    w_high_pct: float = 0.5
    w_critical_pct: float = 1.0
    w_peak: float = 0.25
    tie_margin: float = 3.0
    segment_target_km: float = 5.0
    weather_spacing_km: float = 15.0
    max_weather_points: int = 60
    spinup_h: float = 3.0
    time_step_min: int = 10


class RouteAnalysisRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    origin: PlacePoint
    destination: PlacePoint
    departure: str = Field("now", description="'now' or local wall-clock time at the start, YYYY-MM-DDTHH:MM")


@dataclass
class Seg:
    coords: list[tuple[float, float]]
    length_m: float
    start_km: float
    eta_h: float          # hours after departure at the segment midpoint
    speed_kmh: float | None
    name: str | None
    ref: str | None


# ----------------------------------------------------------------------------- geometry helpers
def _cum(coords: list[tuple[float, float]]) -> np.ndarray:
    la = np.array([c[0] for c in coords])
    lo = np.array([c[1] for c in coords])
    d = haversine_m(la[:-1], lo[:-1], la[1:], lo[1:]) if len(coords) > 1 else np.array([])
    return np.concatenate([[0.0], np.cumsum(d)])


def _point_at(coords, cum, s):
    j = int(np.searchsorted(cum, s, side="right") - 1)
    j = max(0, min(j, len(coords) - 2))
    seg = cum[j + 1] - cum[j]
    t = 0.0 if seg <= 0 else (s - cum[j]) / seg
    a, b = coords[j], coords[j + 1]
    return (a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])), j


def _thin(coords, max_pts):
    if len(coords) <= max_pts:
        return [[round(a, 6), round(b, 6)] for a, b in coords]
    idx = np.unique(np.linspace(0, len(coords) - 1, max_pts).round().astype(int))
    return [[round(coords[i][0], 6), round(coords[i][1], 6)] for i in idx]


def segment_route(route: dict, target_km: float) -> list[Seg]:
    """Split a provider route into consecutive segments of about target_km (fewer for short routes).

    Travel time: piecewise-linear in the provider's step distances/durations when steps exist,
    otherwise proportional to distance with the provider's total duration."""
    coords = route["coords"]
    cum = _cum(coords)
    total = float(cum[-1])
    if total <= 0:
        raise ValueError("route geometry has zero length")
    n = int(min(120, max(1, round(total / 1000 / max(0.5, target_km)))))
    n = max(n, min(12, int(total // 2000)))            # short trips: at least one segment per ~2 km, up to 12
    L = total / n
    # provider step table (distance fraction → time, name)
    steps = route.get("steps") or []
    pd = sum(s["distance_m"] for s in steps) or route["distance_m"]
    if steps:
        b_frac = np.concatenate([[0.0], np.cumsum([s["distance_m"] for s in steps]) / pd])
        b_time = np.concatenate([[0.0], np.cumsum([s["duration_s"] for s in steps])]) / 3600
    else:
        b_frac = np.array([0.0, 1.0])
        b_time = np.array([0.0, route["duration_s"] / 3600])

    def time_at(frac):
        return float(np.interp(frac, b_frac, b_time))

    out: list[Seg] = []
    for k in range(n):
        s0, s1 = k * L, (k + 1) * L if k < n - 1 else total
        p0, j0 = _point_at(coords, cum, s0)
        p1, j1 = _point_at(coords, cum, s1)
        pts = [p0] + [coords[i] for i in range(j0 + 1, j1 + 1) if s0 < cum[i] < s1] + [p1]
        f0, f1 = s0 / total, s1 / total
        t0, t1 = time_at(f0), time_at(f1)
        name = ref = None
        if steps:  # dominant step by overlap
            best, bl = None, 0.0
            for i, st in enumerate(steps):
                ov = max(0.0, min(f1, b_frac[i + 1]) - max(f0, b_frac[i]))
                if ov > bl and (st["name"] or st["ref"]):
                    best, bl = st, ov
            if best:
                name, ref = best["name"], best["ref"]
        length = s1 - s0
        speed = (length / 1000) / (t1 - t0) if t1 - t0 > 1e-6 else None
        out.append(Seg(pts, length, s0 / 1000, time_at((f0 + f1) / 2), speed, name, ref))
    return out


def sample_weather_points(routes: list[dict], spacing_km: float, cap: int) -> list[tuple[float, float]]:
    """Points every ~spacing_km along every route (plus ends), merged on a ~0.08° grid (finer than nothing,
    coarser than the ~9–11 km provider grid would usefully resolve). Spacing grows if the cap is exceeded."""
    sp = spacing_km
    while True:
        seen: dict[tuple[int, int], tuple[float, float]] = {}
        for r in routes:
            cum = _cum(r["coords"])
            total = float(cum[-1])
            m = max(1, int(round(total / 1000 / sp)))
            for k in range(m + 1):
                p, _ = _point_at(r["coords"], cum, total * k / m)
                key = (round(p[0] / 0.08), round(p[1] / 0.08))
                seen.setdefault(key, (round(p[0], 4), round(p[1], 4)))
        if len(seen) <= cap:
            return list(seen.values())
        sp *= 1.4


def build_route_graph(k: int, segs: list[Seg]) -> RoadGraphGeo:
    nodes: dict[str, tuple[float, float]] = {}
    segments: list[RoadSegmentGeo] = []
    G = nx.MultiGraph()
    for i, s in enumerate(segs):
        a, b = f"R{k}N{i}", f"R{k}N{i + 1}"
        nodes[a], nodes[b] = s.coords[0], s.coords[-1]
        chord = float(haversine_m(s.coords[0][0], s.coords[0][1], s.coords[-1][0], s.coords[-1][1]))
        attrs = {"road_name": s.name, "road_ref": s.ref, "road_class": None, "maxspeed_kmh": None, "maxspeed_raw": None,
                 "surface": None, "bridge": None, "tunnel": None, "oneway": None, "lanes": None,
                 "sinuosity_curvature": round(max(0.0, 1.0 - chord / s.length_m), 4) if s.length_m > 0 else 0.0,
                 "bearing_deg": round(bearing_deg(s.coords[0][0], s.coords[0][1], s.coords[-1][0], s.coords[-1][1]), 1),
                 "provider_speed_kmh": round(min(130.0, max(10.0, s.speed_kmh)), 1) if s.speed_kmh else None}
        segments.append(RoadSegmentGeo(f"R{k}-S{i:03d}", 0, i, list(s.coords), a, b, s.length_m, {}, attrs))
        G.add_edge(a, b)
    for nid, (la, lo) in nodes.items():
        G.nodes[nid].update(lat=la, lon=lo)
    stats = {"segments": len(segments), "total_length_km": round(sum(s.length_m for s in segs) / 1000, 2),
             "named_segments": sum(1 for s in segs if s.name or s.ref), "connected_components": 1}
    return RoadGraphGeo(segments, nodes, G, stats)


# ----------------------------------------------------------------------------- timing
def resolve_departure(departure: str, now_utc: datetime | None = None) -> dict:
    """'now' → forecast from the current hour; a local time → forecast (up to ~4 days ahead) or historical replay
    (≥ 2 days ago). Raises ValueError with a readable message otherwise."""
    now = (now_utc or datetime.now(timezone.utc)).replace(tzinfo=None)
    if departure == "now":
        return {"mode": "forecast", "departure_local": None}
    try:
        t = datetime.fromisoformat(departure).replace(second=0, microsecond=0)
    except ValueError:
        raise ValueError("The departure time could not be read.") from None
    if t <= now - timedelta(days=2, hours=14):
        if t.year < 1950:
            raise ValueError("Weather history is available from 1950 onwards.")
        return {"mode": "historical", "departure_local": t}
    if t < now - timedelta(hours=14):
        raise ValueError("Departures in the last two days are not available. Choose 'Leave now', or a date at least "
                         "two days ago to replay past weather.")
    if t > now + timedelta(hours=96):
        raise ValueError("Forecasts are available for departures up to about 4 days ahead.")
    return {"mode": "forecast", "departure_local": t}


# ----------------------------------------------------------------------------- per-route evaluation
def _level(r: float, th: RiskThresholds) -> str:
    return "critical" if r >= th.critical else "high" if r >= th.high else "moderate" if r >= th.moderate else "low"


def _f(x) -> float | None:
    try:
        v = float(x)
    except (TypeError, ValueError):
        return None
    return v if math.isfinite(v) else None


def _hour_series(ds_like: dict, var: str, gi: int, local_iso: str) -> float | None:
    tl = ds_like.get("times_local") or []
    col = (ds_like.get("hourly") or {}).get(var)
    if not col or not tl:
        return None
    key = local_iso[:13] + ":00"
    if key in tl:
        return _f(col[gi][tl.index(key)])
    return None


def evaluate_route(res: dict, segs: list[Seg], dep_off_h: float, th: RiskThresholds, wt: RiskWeights,
                   rs: RouteSettings) -> dict:
    """Arrival-time values for every segment + route metrics. `res` is the shared engine's result."""
    s = res["series"]
    times = np.array(res["times_h"])
    dt = float(times[1] - times[0]) if len(times) > 1 else 1.0
    tl = res["weather"]["times_local_sim"]
    hg = res["h_geometry"]
    wx = res["weather"]
    out = []
    for i, sg in enumerate(segs):
        t = dep_off_h + sg.eta_h
        k = int(min(len(times) - 1, max(0, round(t / dt))))
        k2 = int(min(len(times) - 1, k + round(1 / dt)))
        r = float(s["risk"][k][i])
        vis = float(s["visibility_m"][k][i])
        comp = {"visibility": wt.visibility * float(s["h_visibility"][k][i]), "road": wt.road * float(s["h_road"][k][i]),
                "geometry": wt.geometry * float(hg[i])}
        main = max(comp, key=comp.get)
        gi = res["network"]["segments"][i]["weather_grid_index"]
        pr = _hour_series(wx, "precipitation", gi, tl[k])
        sn = _hour_series(wx, "snowfall", gi, tl[k])
        temp = float(s["temperature_c"][k][i])
        wet = float(s["road_wetness"][k][i])
        if main == "visibility":
            text = "Reduced visibility due to modelled fog" if vis < 1000 else "Slightly reduced visibility (modelled haze)"
        elif main == "road":
            text = ("Snow on the road (snowfall in the weather data)" if sn and sn > 0 else
                    "Possible ice: near-freezing temperature on a wet surface" if temp <= 1 and wet > 0.4 else
                    "Wet road from rain" if pr and pr > 0.1 else "Damp road surface (modelled)")
        else:
            text = "Curves or a steep gradient at this road's travel speed"
        rr2 = float(s["risk"][k2][i])
        trend = "rising" if rr2 - r > 5 else "falling" if r - rr2 > 5 else "steady"
        seg_meta = res["network"]["segments"][i]
        out.append({
            "id": seg_meta["segment_id"], "name": sg.name, "ref": sg.ref,
            "label": " · ".join(x for x in (sg.ref, sg.name) if x) or None,
            "coords": _thin(sg.coords, 40), "length_m": round(sg.length_m, 1), "start_km": round(sg.start_km, 2),
            "eta_local": tl[k], "eta_h": round(sg.eta_h, 3), "risk": round(r, 1), "level": _level(r, th),
            "visibility_m": round(vis), "fog": round(float(s["fog"][k][i]), 3), "factor": main, "factor_text": text,
            "trend": trend, "temperature_c": round(temp, 1), "humidity_pct": round(float(s["relative_humidity_pct"][k][i])),
            "wind_ms": round(float(s["wind_speed_ms"][k][i]), 1), "precip_mm_h": pr, "snowfall_cm_h": sn,
            "road_wetness": round(wet, 2), "weather_point_km": round(seg_meta["weather_grid_distance_m"] / 1000, 1),
            "elevation_m": seg_meta.get("elevation_m"), "speed_kmh": seg_meta.get("speed_kmh"),
        })
    L = np.array([x["length_m"] for x in out])
    R = np.array([x["risk"] for x in out])
    V = np.array([x["visibility_m"] for x in out])
    tot = float(L.sum())
    hi = R >= th.high
    cr = R >= th.critical
    mean_r = float((L * R).sum() / tot)
    p_hi = float(100 * L[hi].sum() / tot)
    p_cr = float(100 * L[cr].sum() / tot)
    peak = float(R.max())
    score = mean_r + rs.w_high_pct * p_hi + rs.w_critical_pct * p_cr + rs.w_peak * max(0.0, peak - th.high)
    # contiguous high-or-worse stretches, in travel order
    windows, cur = [], None
    for x in out:
        if x["risk"] >= th.high:
            if cur is None:
                cur = {"from_km": x["start_km"], "to_km": x["start_km"] + x["length_m"] / 1000, "from_local": x["eta_local"],
                       "to_local": x["eta_local"], "names": [], "worst": x["level"], "min_visibility_m": x["visibility_m"]}
            cur["to_km"] = x["start_km"] + x["length_m"] / 1000
            cur["to_local"] = x["eta_local"]
            if x["label"] and x["label"] not in cur["names"]:
                cur["names"].append(x["label"])
            if x["level"] == "critical":
                cur["worst"] = "critical"
            cur["min_visibility_m"] = min(cur["min_visibility_m"], x["visibility_m"])
        elif cur:
            windows.append(cur)
            cur = None
    if cur:
        windows.append(cur)
    for w in windows:
        w["from_km"], w["to_km"] = round(w["from_km"], 1), round(w["to_km"], 1)
        w["names"] = w["names"][:3]
    counts = {lv: int(sum(1 for x in out if x["level"] == lv)) for lv in ("low", "moderate", "high", "critical")}
    km = {lv: round(float(L[[x["level"] == lv for x in out]].sum()) / 1000, 1) for lv in ("low", "moderate", "high", "critical")}
    metrics = {
        "mean_risk": round(mean_r, 1), "max_risk": round(peak, 1), "pct_high_or_worse": round(p_hi, 1),
        "pct_critical": round(p_cr, 1), "high_km": round(float(L[hi].sum()) / 1000, 1),
        "critical_km": round(float(L[cr].sum()) / 1000, 1), "min_visibility_m": int(V.min()),
        "mean_visibility_m": int(round(float((L * V).sum() / tot))), "segments": len(out), "segment_counts": counts,
        "km_by_level": km, "min_temperature_c": round(min(x["temperature_c"] for x in out), 1),
        "max_humidity_pct": max(x["humidity_pct"] for x in out), "max_wind_ms": max(x["wind_ms"] for x in out),
        "any_precip": any((x["precip_mm_h"] or 0) > 0.1 for x in out),
        "any_snowfall": any((x["snowfall_cm_h"] or 0) > 0 for x in out),
        "max_weather_point_km": max(x["weather_point_km"] for x in out),
    }
    worst = max(out, key=lambda x: x["risk"])
    return {"segments": out, "metrics": metrics, "score": round(score, 2), "windows": windows[:6],
            "overall_level": _level(peak, th), "worst_segment": {k: worst[k] for k in ("id", "label", "risk", "level", "eta_local", "factor_text")}}


# ----------------------------------------------------------------------------- advice + explanation
ADVICE = {
    "speed": ("gauge", "Reduce speed", "Slow down where visibility drops.",
              "Stopping distance grows with speed. In fog you see hazards later, so a lower speed gives you time to react."),
    "distance": ("ruler", "Keep distance", "Leave extra space to the vehicle ahead.",
                 "A longer gap gives you more time to brake if the vehicle in front stops suddenly in poor visibility."),
    "lights": ("lightbulb", "Use low beams", "Switch on low beams or fog lights, not high beams.",
               "High beams reflect off fog droplets and make visibility worse."),
    "ice": ("snowflake", "Watch for ice", "Brake and steer gently on cold, wet stretches.",
            "Near freezing, wet roads can ice over, and ice is hard to see."),
    "snow": ("snowflake", "Prepare for snow", "Carry chains and allow extra time where snow is expected.",
             "Snow reduces grip and can close mountain roads. Check official advisories."),
    "wet": ("droplets", "Brake earlier", "Roads are wet: brake earlier and avoid sudden moves.",
            "Water on the road reduces tyre grip and increases stopping distance."),
    "wind": ("wind", "Hold steady in gusts", "Expect strong gusts on open stretches and bridges.",
             "Strong side winds can push light vehicles. Keep both hands on the wheel."),
    "timing": ("clock", "Consider your timing", "The riskiest stretch is around {when}. Leaving at a different time may help.",
               "Fog usually forms overnight and clears after sunrise. The model's estimate changes with departure time."),
    "calm": ("check", "Conditions look calm", "No raised winter risk is estimated on this route.",
             "This is based on current weather data and can change. A quick re-check before leaving helps."),
    "recheck": ("refresh", "Check again before leaving", "Re-run the analysis if the weather changes.",
                "Forecasts update every hour, and fog can form quickly on calm, humid nights."),
}


def route_advice(ev: dict, th: RiskThresholds) -> list[dict]:
    m = ev["metrics"]
    segs = ev["segments"]
    keys: list[str] = []
    fog = any(x["factor"] == "visibility" and x["risk"] >= th.moderate and x["visibility_m"] < 1000 for x in segs)
    if m["any_snowfall"]:
        keys.append("snow")
    if any(x["temperature_c"] <= 1 and x["road_wetness"] > 0.4 for x in segs):
        keys.append("ice")
    if fog:
        keys += ["speed", "lights", "distance"]
    if m["any_precip"] and "wet" not in keys:
        keys.append("wet")
    if m["max_wind_ms"] >= 10:
        keys.append("wind")
    if ev["windows"] and len(keys) < 3:
        keys.append("timing")
    if not keys:
        keys = ["calm", "recheck"]
    elif len(keys) < 3:
        keys.append("recheck")
    out = []
    for k in keys[:3]:
        icon, title, text, why = ADVICE[k]
        if k == "timing":
            w = ev["windows"][0]
            text = text.format(when=w["from_local"][11:16])
        out.append({"key": k, "icon": icon, "title": title, "text": text, "why": why})
    return out


def _hm(sec: float) -> str:
    h, m = divmod(int(round(sec / 60)), 60)
    return f"{h} h {m:02d} min" if h else f"{m} min"


def explain(ranked: list[dict], rs: RouteSettings) -> tuple[str, list[str]]:
    """Explanation from actual differences between the recommended route and each alternative."""
    best = ranked[0]
    if len(ranked) > 1 and all(abs(r["score"] - best["score"]) < rs.tie_margin for r in ranked[1:]):
        faster = [r for r in ranked[1:] if r["duration_s"] > best["duration_s"]]
        tail = (f" {best['name']} is recommended because it is the fastest of them ({_hm(best['duration_s'])})." if faster else "")
        return (f"All {len(ranked)} routes have about the same estimated winter-related risk (scores within "
                f"{rs.tie_margin:g} points of each other).{tail}"), []
    if len(ranked) == 1:
        return ("Only one route was returned by the routing provider, so there was nothing to compare. "
                "Its estimated winter conditions are shown below."), []
    notes = []
    reasons = []
    for alt in ranked[1:]:
        a, b = best["metrics"], alt["metrics"]
        diffs = []
        if b["high_km"] - a["high_km"] >= 0.5:
            diffs.append(f"{b['high_km'] - a['high_km']:.1f} km less high-risk road")
        if b["mean_risk"] - a["mean_risk"] >= 2:
            diffs.append(f"lower average estimated risk ({a['mean_risk']:.0f} vs {b['mean_risk']:.0f})")
        if b["max_risk"] - a["max_risk"] >= 5:
            diffs.append(f"a less severe worst section ({a['max_risk']:.0f} vs {b['max_risk']:.0f})")
        if a["min_visibility_m"] - b["min_visibility_m"] >= 100 and b["min_visibility_m"] < 2000:
            diffs.append(f"better lowest visibility ({a['min_visibility_m']} m vs {b['min_visibility_m']} m)")
        gap = alt["score"] - best["score"]
        if gap < rs.tie_margin:
            notes.append(f"{alt['name']} has a very similar estimate (difference {gap:.1f} points, below the "
                         f"{rs.tie_margin:g}-point margin). Either route is reasonable, so check travel time too.")
        elif diffs:
            reasons.append(f"compared with {alt['name']}: " + ", ".join(diffs))
        else:
            reasons.append(f"compared with {alt['name']}: a lower combined risk score ({best['score']:.0f} vs {alt['score']:.0f})")
    if reasons:
        text = f"{best['name']} is recommended because its evaluated road sections have lower modelled winter-risk exposure: " \
               + "; ".join(reasons) + "."
    else:
        text = (f"{best['name']} has the lowest combined risk score, but the alternatives are within the similarity margin, "
                "so the routes have about the same estimated winter risk.")
    return text, notes


# ----------------------------------------------------------------------------- main entry
def analyze_routes(req: RouteAnalysisRequest, providers: Providers, model: RealModelParams, rs: RouteSettings,
                   th: RiskThresholds, wt: RiskWeights, progress: Progress = lambda s, d: None,
                   cancelled: Callable[[], bool] = lambda: False) -> tuple[dict, list[dict]]:
    """Returns (summary result, per-route full engine results for 3D/timeline)."""
    t0 = time.perf_counter()
    timing = resolve_departure(req.departure)
    o, d = req.origin, req.destination

    # 1 ── routes
    progress(0, {"message": "Asking the routing service for route alternatives"})
    rt = get_routes(providers, (o.lat, o.lon), (d.lat, d.lon))
    routes = rt["routes"]
    segs_all = [segment_route(r, rs.segment_target_km) for r in routes]
    progress(1, {"routes_found": len(routes), "segments": sum(len(s) for s in segs_all),
                 "route_km": [round(r["distance_m"] / 1000, 1) for r in routes]})
    if cancelled():
        raise InterruptedError

    # 2 ── weather (one multi-location request)
    travel_h = max(r["duration_s"] for r in routes) / 3600
    pts = sample_weather_points(routes, rs.weather_spacing_km, rs.max_weather_points)
    progress(1, {"routes_found": len(routes), "segments": sum(len(s) for s in segs_all), "weather_points": len(pts),
                 "message": f"Requesting weather for {len(pts)} points along the routes"})
    need_h = rs.spinup_h + travel_h + 2
    if timing["mode"] == "historical":
        dep = timing["departure_local"]
        start_d = (dep - timedelta(hours=rs.spinup_h + 1)).date().isoformat()
        end_d = (dep + timedelta(hours=travel_h + 3)).date().isoformat()
        weather = providers.weather("historical", pts, start_date=start_d, end_date=end_d)
    else:
        ahead = 0.0
        if timing["departure_local"]:
            ahead = max(0.0, (timing["departure_local"] - datetime.now(timezone.utc).replace(tzinfo=None)).total_seconds() / 3600) + 15
        weather = providers.weather("forecast", pts, forecast_hours=int(min(384, math.ceil(ahead + need_h + 2))),
                                    past_hours=int(math.ceil(rs.spinup_h)) + 1)
    ds = parse_openmeteo(weather, pts)
    progress(2, {"routes_found": len(routes), "weather_points": len(ds.grid), "weather_source": ds.provenance()["data_type"]})
    if cancelled():
        raise InterruptedError

    # departure and simulation window in local time of the weather data
    times_local = [datetime.fromisoformat(t) for t in ds.times_local]
    if timing["mode"] == "forecast" and timing["departure_local"] is None:
        cur = ds.current[0]["time"] if ds.current else None
        dep = datetime.fromisoformat(cur).replace(minute=0) if cur else times_local[0]
    else:
        dep = timing["departure_local"]
    start = max(times_local[0], dep - timedelta(hours=rs.spinup_h))
    duration_h = (dep - start).total_seconds() / 3600 + travel_h + 1.0
    if dep + timedelta(hours=travel_h + 0.5) > times_local[-1]:
        raise ValueError(f"weather data covers {ds.times_local[0]} – {ds.times_local[-1]} (local time); the journey "
                         f"departing {dep.isoformat(timespec='minutes')} is not fully covered")
    if duration_h > 48:
        raise ValueError("This journey is too long to analyse in one go (over about 44 hours of driving).")

    # 3 ── elevation (optional) for every segment of every route
    elev_pts = []
    for segs in segs_all:
        for sg in segs:
            mid = sg.coords[len(sg.coords) // 2]
            elev_pts += [sg.coords[0], mid, sg.coords[-1]]
    try:
        elev = providers.elevation(elev_pts)
        elev_err = None
    except ProviderError as e:
        elev, elev_err = [None] * len(elev_pts), e.message
    progress(3, {"routes_found": len(routes), "weather_points": len(ds.grid), "segments": len(elev_pts) // 3,
                 "elevation": "available" if elev_err is None else "unavailable"})
    if cancelled():
        raise InterruptedError

    # 4 ── shared engine per route
    evaluated, fulls, ofs = [], [], 0
    seg_done = 0
    for k, (r, segs) in enumerate(zip(routes, segs_all)):
        n = len(segs)
        ev_r = elev[3 * ofs: 3 * (ofs + n)]
        ofs += n
        rg = build_route_graph(k, segs)
        mid = r["coords"][len(r["coords"]) // 2]
        cfg = RealWorldConfig(location=LocationInfo(name=f"{o.name} → {d.name}"),
                              region=Region(kind="circle", center=(mid[0], mid[1]), radius_m=1000, label=f"Route {k + 1}"),
                              weather_mode=timing["mode"],
                              start_date=start.date().isoformat() if timing["mode"] == "historical" else None,
                              duration_h=max(1.0, round(duration_h, 2)), time_step_min=rs.time_step_min,
                              optimizer="none", model=model)
        inputs = {"roads": {"source": rt["provider_name"], "endpoint": rt.get("endpoint"), "osm_base": None,
                            "elements": [], "_cache": rt.get("_cache")},
                  "elevation": {"values": ev_r, "error": elev_err, "source": ELEVATION_SOURCE},
                  "weather": weather, "weather_points": pts}
        name = f"Route {chr(65 + k)}"
        base = {"index": k, "name": name, "provider_summary": r.get("summary"), "distance_m": round(r["distance_m"]),
                "duration_s": round(r["duration_s"]), "coords": _thin(r["coords"], 900)}
        try:
            res = run_real(cfg, inputs, th, wt, rg=rg, frame=LocalFrame(*mid), start_local=start)
        except ValueError as e:
            evaluated.append({**base, "evaluated": False, "unevaluated_reason": str(e)})
            fulls.append({})
            continue
        dep_off = (dep - start).total_seconds() / 3600
        ev = evaluate_route(res, segs, dep_off, th, wt, rs)
        res["geo"]["region"] = {"kind": "route", "label": name, "ring": None, "centroid": [mid[0], mid[1]],
                                "area_km2": None, "extent_m": None}
        res["route"] = {"index": k, "name": name, "departure_local": dep.isoformat(timespec="minutes"),
                        "departure_offset_h": round(dep_off, 3)}
        fulls.append(res)
        evaluated.append({**base, "evaluated": True, **ev, "advice": route_advice(ev, th),
                          "summary_names": sorted({x["ref"] for x in ev["segments"] if x["ref"]})[:4]})
        seg_done += n
        progress(3, {"routes_found": len(routes), "routes_evaluated": k + 1, "segments_evaluated": seg_done,
                     "weather_points": len(ds.grid)})
        if cancelled():
            raise InterruptedError

    # 5 ── compare
    progress(4, {"routes_found": len(routes), "routes_evaluated": sum(1 for e in evaluated if e["evaluated"]),
                 "segments_evaluated": seg_done})
    ok = sorted([e for e in evaluated if e["evaluated"]], key=lambda e: (e["score"], e["duration_s"]))
    if ok:
        # routes within the similarity margin of the lowest score are treated as equally safe: the faster one leads
        close = [e for e in ok if e["score"] - ok[0]["score"] < rs.tie_margin]
        lead = min(close, key=lambda e: e["duration_s"])
        ok = [lead] + [e for e in ok if e is not lead]
    if not ok:
        raise ValueError("None of the routes could be evaluated: " + "; ".join(e["unevaluated_reason"] for e in evaluated))
    for rank, e in enumerate(ok, 1):
        e["rank"] = rank
    best = ok[0]
    text, notes = explain(ok, rs)
    single = len(routes) == 1
    # 6 ── recommendation
    progress(5, {"routes_found": len(routes), "recommended": best["name"]})
    prov = ds.provenance()
    return ({
        "kind": "route_analysis",
        "origin": o.model_dump(), "destination": d.model_dump(),
        "departure_local": dep.isoformat(timespec="minutes"), "departure_choice": req.departure,
        "weather_mode": timing["mode"], "timezone": prov.get("timezone"),
        "routing": {"provider": rt["provider"], "provider_name": rt["provider_name"], "licence": rt.get("licence"),
                    "alternatives_returned": len(routes), "cache": rt.get("_cache")},
        "weather": {k: prov.get(k) for k in ("source", "data_type", "mode", "retrieved_at", "timezone", "licence",
                                             "missing_variables", "available_variables")},
        "weather_points": len(ds.grid),
        "routes": evaluated, "ranking": [e["index"] for e in ok], "recommended": best["index"],
        "explanation": text, "notes": notes,
        "single_route_note": "Only one route was returned by the routing service. No alternative route is available "
                             "to compare." if single else None,
        "aggregation": {"formula": "score = mean_risk + a_high·%high + a_crit·%critical + a_peak·max(0, max_risk − high)",
                        "a_high": rs.w_high_pct, "a_crit": rs.w_critical_pct, "a_peak": rs.w_peak,
                        "tie_margin": rs.tie_margin, "risk_at": "time the traveller reaches each segment"},
        "thresholds": {"moderate": th.moderate, "high": th.high, "critical": th.critical},
        "assumptions": [
            "Routes are exactly the alternatives returned by the routing service. None were added or removed.",
            "Each segment is evaluated at the time you would reach it: departure time plus the routing service's travel time.",
            f"Weather comes from {len(ds.grid)} Open-Meteo points along the routes. Each segment uses its nearest point, "
            "with no spatial interpolation, and the distance to that point is recorded.",
            "Fog, visibility and risk are VisibilitySim model estimates, not roadside measurements. This is not a "
            "guarantee of a safe journey; follow official road advisories.",
            "Travel speed per segment is the routing service's average (distance ÷ time). Road surface data is not "
            "provided by the routing service, so it is treated as unavailable.",
        ] + ([f"Elevation unavailable ({elev_err}): terrain treated as flat."] if elev_err else []),
        "runtime_s": round(time.perf_counter() - t0, 2),
    }, fulls)
