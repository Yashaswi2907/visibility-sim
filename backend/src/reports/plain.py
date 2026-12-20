"""Plain-language summary of a stored simulation result, for the simple User Portal and the user PDF.

Every sentence here is derived from numbers in the stored result. Explanations ("why") are only
emitted when the weather inputs at that time actually show the condition. Nothing is invented:
if a value is missing it is left out, never shown as zero.
"""
from __future__ import annotations

import math
from datetime import datetime

LEVELS = ("low", "moderate", "high", "critical")
LEVEL_TEXT = {
    "low": ("Lower estimated risk", "The model shows relatively good estimated visibility on these roads."),
    "moderate": ("Moderate estimated risk", "Be attentive and keep an eye on changing conditions."),
    "high": ("High estimated risk", "Take extra care and check the route before you travel."),
    "critical": ("Critical estimated risk",
                 "The model shows severe visibility concerns. Consider delaying or rethinking the trip and follow "
                 "official road and weather advisories."),
}
DISCLAIMER = ("Road visibility and risk are estimates from the VisibilitySim model, not measurements from roadside "
              "sensors. They are not official warnings or road closures. Always follow official traffic and weather "
              "advisories.")


def level_of(r: float, th: dict) -> str:
    if r >= th["critical"]:
        return "critical"
    if r >= th["high"]:
        return "high"
    if r >= th["moderate"]:
        return "moderate"
    return "low"


def _fin(x) -> float | None:
    try:
        v = float(x)
    except (TypeError, ValueError):
        return None
    return v if math.isfinite(v) else None


def _clock(t: str | None) -> str | None:
    if not t:
        return None
    try:
        d = datetime.fromisoformat(t)
    except ValueError:
        return t
    return d.strftime("%a %d %b, %H:%M")


def _vis_text(v: float) -> str:
    return f"about {v / 1000:.1f} km" if v >= 1000 else f"about {int(v / 10 + 0.5) * 10} m"


def _times(result: dict) -> list[str | None]:
    w = result.get("weather") or {}
    loc = w.get("times_local_sim")
    if loc:
        return list(loc)
    return [f"T+{h:g} h" for h in result["times_h"]]   # synthetic runs have no calendar time


def plain_summary(result: dict, opt: dict | None = None) -> dict:
    th = result["thresholds"]
    s = result["series"]
    risk, vis = s["risk"], s["visibility_m"]
    T, n = len(risk), len(risk[0]) if risk else 0
    segs = result["network"]["segments"]
    times = _times(result)
    real = result.get("mode") == "real"

    # -------------------------------------------------------------- per road
    roads = []
    for i, sg in enumerate(segs):
        col = [risk[k][i] for k in range(T)]
        vcol = [vis[k][i] for k in range(T)]
        kp = max(range(T), key=lambda k: col[k])
        kv = min(range(T), key=lambda k: vcol[k])
        trend = col[-1] - col[0]
        roads.append({
            "segment_id": sg["segment_id"],
            "name": sg.get("road_name") or None,
            "road_kind": (sg.get("road_class") or sg.get("road_type") or "").replace("_", " ") or None,
            "now_level": level_of(col[0], th), "now_risk": round(col[0], 1),
            "peak_level": level_of(col[kp], th), "peak_risk": round(col[kp], 1), "peak_time": times[kp],
            "now_visibility_m": round(vcol[0]), "min_visibility_m": round(vcol[kv]), "min_visibility_time": times[kv],
            "trend": "rising" if trend > 5 else "falling" if trend < -5 else "steady",
            "midpoint_latlon": sg.get("midpoint_latlon"),
        })

    count_now = {lv: sum(1 for r in roads if r["now_level"] == lv) for lv in LEVELS}
    count_peak = {lv: sum(1 for r in roads if r["peak_level"] == lv) for lv in LEVELS}
    worst = max(LEVELS.index(r["peak_level"]) for r in roads) if roads else 0
    worst_level = LEVELS[worst]

    # -------------------------------------------------------------- over time (hourly-ish samples)
    step = max(1, round(60 / max(1, result["config"]["time_step_min"])))
    timeline = []
    for k in range(0, T, step):
        row = risk[k]
        timeline.append({
            "time": times[k], "hours_from_start": result["times_h"][k],
            "roads_high_or_worse": sum(1 for r in row if r >= th["high"]),
            "roads_moderate": sum(1 for r in row if th["moderate"] <= r < th["high"]),
            "max_risk": round(max(row), 1), "mean_risk": round(sum(row) / n, 1),
            "min_visibility_m": round(min(vis[k])),
            "temperature_c": _fin(s["temperature_c"][k][0]),
            "humidity_pct": _fin(s["relative_humidity_pct"][k][0]),
        })
    # first and last time any road is at high or worse
    hi = [k for k in range(T) if max(risk[k]) >= th["high"]]
    window = None
    if hi:
        window = {"from": times[hi[0]], "to": times[hi[-1]], "from_h": result["times_h"][hi[0]],
                  "to_h": result["times_h"][hi[-1]], "until_end": hi[-1] == T - 1}

    # -------------------------------------------------------------- why (only when the inputs show it)
    kw = max(range(T), key=lambda k: sum(risk[k]))
    rh = _fin(s["relative_humidity_pct"][kw][0])
    tc = _fin(s["temperature_c"][kw][0])
    td = _fin(s["dew_point_c"][kw][0])
    ws = _fin(s["wind_speed_ms"][kw][0])
    pr = None
    w = result.get("weather") or {}
    reasons: list[str] = []
    if rh is not None and rh >= 95:
        reasons.append(f"The air is close to saturation (humidity about {rh:.0f}%), which favours fog.")
    elif rh is not None and rh >= 85:
        reasons.append(f"Humidity is high (about {rh:.0f}%).")
    if tc is not None and td is not None and tc - td <= 1.5:
        reasons.append(f"The temperature ({tc:.1f} °C) is within {max(0.0, tc - td):.1f} °C of the dew point.")
    if ws is not None and ws <= 2:
        reasons.append(f"Winds are light (about {ws:.1f} m/s), so fog can settle instead of being mixed away.")
    elif ws is not None and ws >= 6:
        reasons.append(f"Winds are fairly strong (about {ws:.1f} m/s), which tends to move or thin fog.")
    if real and w.get("hourly", {}).get("precipitation") and times[kw]:
        hour = times[kw][:13] + ":00"
        tl = w.get("times_local", [])
        if hour in tl:
            pr = _fin(w["hourly"]["precipitation"][0][tl.index(hour)])
    if pr is not None and pr > 0.1:
        reasons.append(f"Rain or drizzle (about {pr:.1f} mm/h) makes roads wet.")
    if worst_level == "low" and not reasons:
        reasons.append("Humidity and wind in the weather data do not favour fog during this period.")

    # -------------------------------------------------------------- safety measures from the optimiser
    measures = []
    runs = (opt or {}).get("runs", {})
    best = runs.get("milp") if (runs.get("milp") or {}).get("assignments") else runs.get("greedy")
    names = {r["segment_id"]: r["name"] for r in roads}
    if best and best.get("assignments"):
        for a in best["assignments"]:
            def at(h):
                k = min(range(T), key=lambda j: abs(result["times_h"][j] - h))
                return times[k]
            measures.append({"segment_id": a["segment_id"], "road": names.get(a["segment_id"]),
                             "measure": a["intervention_label"], "from": at(a["start_h"]), "to": at(a["end_h"])})

    # -------------------------------------------------------------- advice (no route claims)
    advice: list[str] = []
    if worst >= 2:
        advice.append("Take extra care on the highlighted roads: slow down, keep a longer gap and use low-beam headlights.")
        if window:
            advice.append(f"Estimated risk is high or worse between {_clock(window['from'])} and {_clock(window['to'])}"
                          f"{' (and may continue after the analysed period)' if window['until_end'] else ''}. "
                          "If your timing is flexible, travelling outside that period may help.")
        advice.append("If another route is available, check its conditions too. This analysis covers only the selected area.")
    elif worst == 1:
        advice.append("Stay attentive: conditions may change, so check again shortly before you leave.")
    else:
        advice.append("No elevated risk is estimated for this period, but conditions can change quickly in winter.")
    advice.append("Check official traffic and weather advisories before travelling.")

    # -------------------------------------------------------------- short, context-aware actions (max 3)
    from ..simulation.route_analysis import ADVICE
    keys: list[str] = []
    min_vis = min(min(row) for row in vis)
    snowy = False
    if real and w.get("hourly", {}).get("snowfall"):
        snowy = any((_fin(v) or 0) > 0 for col in w["hourly"]["snowfall"] for v in col)
    cold_wet = any(s["temperature_c"][k][i] <= 1 and s["road_wetness"][k][i] > 0.4 for k in range(T) for i in range(n))
    if snowy:
        keys.append("snow")
    if cold_wet:
        keys.append("ice")
    if worst >= 2 and min_vis < 1000:
        keys += ["speed", "lights", "distance"]
    if pr is not None and pr > 0.1:
        keys.append("wet")
    if ws is not None and ws >= 10:
        keys.append("wind")
    if window and len(keys) < 3:
        keys.append("timing")
    if not keys:
        keys = ["calm", "recheck"]
    elif len(keys) < 3:
        keys.append("recheck")
    actions = []
    for k in list(dict.fromkeys(keys))[:3]:
        icon, title, text, why = ADVICE[k]
        if k == "timing":
            text = text.format(when=_clock(window["from"]))
        actions.append({"key": k, "icon": icon, "title": title, "text": text, "why": why})

    # -------------------------------------------------------------- weather now (only available values)
    weather_now = None
    if real and w:
        prov = w.get("provenance", {})
        h = w.get("hourly", {})
        times_local = w.get("times_local", [])
        start = w.get("start_time_local")
        k0 = 0
        if start in times_local:
            k0 = times_local.index(start)
        else:
            for j, t in enumerate(times_local):
                if t <= (start or ""):
                    k0 = j

        def val(var):
            col = h.get(var)
            return _fin(col[0][k0]) if col and col[0] and k0 < len(col[0]) else None
        weather_now = {"time": times_local[k0] if times_local else None,
                       "kind": "historical" if prov.get("mode") == "historical" else "forecast",
                       "source": "Open-Meteo",
                       "values": {k: v for k, v in {
                           "temperature_c": val("temperature_2m"), "humidity_pct": val("relative_humidity_2m"),
                           "wind_ms": val("wind_speed_10m"), "rain_mm": val("precipitation"),
                           "snowfall_cm": val("snowfall"), "weather_code": val("weather_code"),
                           "provider_visibility_m": val("visibility")}.items() if v is not None}}

    loc = (result.get("geo") or {}).get("location") or {}
    region = (result.get("geo") or {}).get("region") or {}
    return {
        "mode": "real" if real else "synthetic",
        "place": loc.get("name") or region.get("label") or result["config"].get("scenario_name"),
        "place_detail": loc.get("display_name"),
        "period": {"from": times[0], "to": times[-1], "hours": result["config"]["duration_h"]},
        "overall": {"level": worst_level, "title": LEVEL_TEXT[worst_level][0], "text": LEVEL_TEXT[worst_level][1]},
        "now": {"level": max((r["now_level"] for r in roads), key=LEVELS.index, default="low")},
        "roads_analyzed": len(roads),
        "counts_now": count_now, "counts_peak": count_peak,
        "lowest_visibility": min(({"m": r["min_visibility_m"], "text": _vis_text(r["min_visibility_m"]),
                                   "time": r["min_visibility_time"], "road": r["name"]} for r in roads),
                                 key=lambda x: x["m"], default=None),
        "risk_window": window,
        "reasons": reasons,
        "advice": advice,
        "actions": actions,
        "measures": measures,
        "weather_now": weather_now,
        "timeline": timeline,
        "roads": sorted(roads, key=lambda r: -r["peak_risk"]),
        "disclaimer": DISCLAIMER,
    }
