"""Export formats built from stored model outputs (JSON, CSV, PDF via ReportLab)."""
from __future__ import annotations

import csv
import io
import json
from datetime import datetime, timezone

from ..risk.scoring import RiskThresholds, categorize

LIMITATIONS = [
    "Synthetic mode uses seeded synthetic inputs. Real-world mode uses provider weather (forecast or reanalysis), "
    "which is model output for grid cells, not roadside observations.",
    "Fog formation is a simplified humidity/dew-point driver, not a full atmospheric physics model.",
    "Visibility is a modelled meteorological optical range (Koschmieder's law), not a measured value.",
    "Risk scores are modelled severity indices (0-100), not accident probabilities.",
    "Interventions are recommendations inside the simulation; nothing is physically deployed.",
]

METHODS = [
    "Road network: seeded Delaunay/MST graph (NetworkX), quadratic-Bezier road geometry.",
    "Environment: AR(1) processes with exponential spatial covariance; Magnus dew point.",
    "Fog: graph diffusion + upwind wind advection + saturating formation - linear dissipation, explicit sub-stepping.",
    "Visibility: V = 3.912 / (beta_clear + k_f F).",
    "Risk: 100 (0.65 H_visibility + 0.20 H_road + 0.15 H_geometry).",
    "Optimisation: greedy benefit/cost heuristic and MILP (HiGHS via scipy.optimize.milp).",
    "Real-world mode: OSM road graph split at intersections, geodesic lengths; Open-Meteo hourly weather assigned "
    "per segment from the nearest provider grid cell.",
]


def summary_json(sim: dict, result: dict, opt: dict) -> bytes:
    runs = {m: {k: v for k, v in r.items() if k not in {"residual_risk", "schedule"}} for m, r in opt.get("runs", {}).items()}
    doc = {
        "simulation_id": sim["id"], "scenario": sim["scenario_name"], "status": sim["status"],
        "created_at": sim["created_at"], "completed_at": sim["completed_at"], "execution_env": sim.get("execution_env"),
        "config": result["config"], "thresholds": result["thresholds"], "summary": result["summary"],
        "hazard": result["hazard"], "optimization": runs, "methods": METHODS, "limitations": LIMITATIONS,
        "engine_version": result["engine_version"], "mode": result.get("mode", "synthetic"),
    }
    if result.get("mode") == "real":
        doc["geo"] = {k: v for k, v in result["geo"].items() if k != "nodes"}
        doc["weather_provenance"] = result["weather"]["provenance"]
        doc["weather_assignment"] = result["weather"]["assignment_method"]
        doc["series_provenance"] = result["series_provenance"]
        doc["assumptions"] = result["assumptions"]
        doc["segments"] = [{k: s.get(k) for k in ("segment_id", "osm_id", "road_name", "road_class", "length_m",
                                                   "midpoint_latlon", "speed_kmh", "speed_source", "elevation_m")}
                           for s in result["network"]["segments"]]
    else:
        doc["data_source"] = "SYNTHETIC SIMULATION — generated road network and weather"
    return json.dumps(doc, indent=2).encode()


def timeseries_csv(result: dict) -> bytes:
    s = result["series"]
    th = RiskThresholds(**{k: result["thresholds"][k] for k in ("v_safe_m", "v_min_m", "moderate", "high", "critical")})
    seg_ids = [seg["segment_id"] for seg in result["network"]["segments"]]
    buf = io.StringIO()
    w = csv.writer(buf)
    real = result.get("mode") == "real"
    names = {seg["segment_id"]: seg.get("road_name") or "" for seg in result["network"]["segments"]}
    tl = result.get("weather", {}).get("times_local_sim") if real else None
    w.writerow(["time_h"] + (["time_local", "road_name"] if real else []) + ["segment_id", "temperature_c", "relative_humidity_pct", "dew_point_c", "wind_speed_ms",
                "wind_dir_deg", "fog_concentration", "formation_signal", "visibility_m", "road_wetness", "risk",
                "risk_category"])
    for k, t in enumerate(result["times_h"]):
        cats = categorize(s["risk"][k], th)
        for i, sid in enumerate(seg_ids):
            w.writerow([t] + ([tl[k], names[sid]] if real else []) + [sid, s["temperature_c"][k][i], s["relative_humidity_pct"][k][i], s["dew_point_c"][k][i],
                        s["wind_speed_ms"][k][i], s["wind_dir_deg"][k], s["fog"][k][i], s["formation_signal"][k][i],
                        s["visibility_m"][k][i], s["road_wetness"][k][i], s["risk"][k][i], cats[i]])
    return buf.getvalue().encode()


def risk_csv(result: dict) -> bytes:
    segs = {s["segment_id"]: s for s in result["network"]["segments"]}
    buf = io.StringIO()
    rows = result["hazard"]
    cols = list(rows[0].keys()) if rows else []
    w = csv.writer(buf)
    extra = ["road_name", "osm_id", "midpoint_lat", "midpoint_lon"] if result.get("mode") == "real" else []
    w.writerow(cols + ["road_type", "length_m", "elevation_m", "curvature"] + extra)
    for r in rows:
        s = segs[r["segment_id"]]
        ex = ([s.get("road_name"), s.get("osm_id"), *(s.get("midpoint_latlon") or [None, None])] if extra else [])
        w.writerow([r[c] for c in cols] + [s["road_type"], s["length_m"], s["elevation_m"], s["curvature"]] + ex)
    return buf.getvalue().encode()


def optimization_json(sim: dict, opt: dict) -> bytes:
    return json.dumps({"simulation_id": sim["id"], **opt}, indent=2).encode()


def pdf_report(sim: dict, result: dict, opt: dict) -> bytes:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import CondPageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm,
                            bottomMargin=16 * mm, title=f"VisibilitySim report {sim['id']}")
    ss = getSampleStyleSheet()
    h1 = ParagraphStyle("h1", parent=ss["Heading1"], fontName="Helvetica-Bold", fontSize=18,
                        textColor=colors.HexColor("#111A17"))
    h2s = ParagraphStyle("h2", parent=ss["Heading2"], fontSize=12.5, textColor=colors.HexColor("#752E32"))

    def H(text):
        return [CondPageBreak(45 * mm), Paragraph(text, h2s)]
    body = ParagraphStyle("b", parent=ss["BodyText"], fontSize=10.5, leading=14)
    small = ParagraphStyle("s", parent=body, fontSize=9, leading=12, textColor=colors.HexColor("#444444"))

    def table(rows, widths=None):
        t = Table(rows, colWidths=widths, repeatRows=1)
        t.setStyle(TableStyle([
            ("FONT", (0, 0), (-1, 0), "Helvetica-Bold", 9), ("FONT", (0, 1), (-1, -1), "Helvetica", 9),
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#202824")), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F1EEE5")]),
            ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#A9A89D")), ("VALIGN", (0, 0), (-1, -1), "TOP")]))
        return t

    sm = result["summary"]
    cfg = result["config"]
    el = [Paragraph("VisibilitySim — Simulation Report", h1),
          Paragraph(f"Simulation <b>{sim['id']}</b> · scenario <b>{sim['scenario_name']}</b> · executed in "
                    f"<b>{(sim.get('execution_env') or 'unknown').upper()}</b> mode · generated "
                    f"{datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}", small),
          Spacer(1, 6),
          Paragraph(("REAL-WORLD MODE: real road geometry (OpenStreetMap) and real weather inputs (Open-Meteo); fog, "
                     "visibility and risk are MODELLED by VisibilitySim." if result.get("mode") == "real" else
                     "SYNTHETIC SIMULATION: generated road network and weather.")
                    + " Risk scores are severity indices, not accident probabilities.", small), Spacer(1, 8),
          *H("Configuration"),
          table([["Parameter", "Value"], ["Duration", f"{cfg['duration_h']} h"], ["Time step", f"{cfg['time_step_min']} min"],
                 ["Seed", str(cfg["seed"])], ["Resource budget", str(cfg["resource_budget"])],
                 ["Optimizer", cfg["optimizer"]], ["Segments", str(sm["segments"])]], [60 * mm, 100 * mm]),
          *H("Summary"),
          table([["Metric", "Value"], ["Mean modelled visibility", f"{sm['mean_visibility_m']:.0f} m"],
                 ["Minimum modelled visibility", f"{sm['min_visibility_m']:.0f} m"],
                 ["Maximum risk", f"{sm['max_risk']:.1f}"], ["Mean risk", f"{sm['mean_risk']:.1f}"],
                 ["Segments becoming hazardous later", ", ".join(sm["segments_becoming_hazardous"]) or "none"]],
                [60 * mm, 100 * mm])]

    if result.get("mode") == "real":
        g, wp = result["geo"], result["weather"]["provenance"]
        reg = g["region"]
        el += H("Location and data sources")
        el.append(table([["Item", "Value"],
                         ["Location", str(g["location"].get("display_name") or g["location"].get("name") or reg.get("label") or "—")[:90]],
                         ["Region", f"{reg['kind']}, {reg['area_km2']} km², centroid {reg['centroid'][0]:.5f}, {reg['centroid'][1]:.5f}"],
                         ["Road data", f"{g['road_data']['source']}; OSM base {g['road_data'].get('osm_base') or '—'}"],
                         ["Road network", f"{g['road_data']['stats']['segments']} segments, {g['road_data']['stats']['total_length_km']} km"],
                         ["Weather", f"{wp['source']} — {wp['data_type']}"[:95]],
                         ["Weather retrieved", str(wp["retrieved_at"])],
                         ["Simulation start (local)", str(result["weather"]["start_time_local"])],
                         ["Weather assignment", result["weather"]["assignment_method"][:95]],
                         ["Elevation", g["elevation"]["source"] if g["elevation"]["available"] else "unavailable"]],
                        [45 * mm, 125 * mm]))
        el += H("Assumptions (real-world mode)")
        el += [Paragraph("• " + a, body) for a in result.get("assumptions", [])]
    el += H("Highest-risk segments")
    top = sorted(result["hazard"], key=lambda h: -h["max_future_risk"])[:10]
    names = {sg["segment_id"]: (sg.get("road_name") or "") for sg in result["network"]["segments"]}
    el.append(table([["Segment", "Now", "Peak", "Peak at (h)", "High in (h)", "Hours ≥ high", "Min vis (m)"]] +
                    [[(h["segment_id"] + (f"\n{names[h['segment_id']][:22]}" if names.get(h["segment_id"]) else "")), f"{h['current_risk']:.1f}", f"{h['max_future_risk']:.1f}", f"{h['time_to_peak_h']:.2f}",
                      "—" if h["time_to_high_risk_h"] is None else f"{h['time_to_high_risk_h']:.2f}",
                      f"{h['duration_above_high_h']:.2f}", f"{h['min_visibility_m']:.0f}"] for h in top]))

    runs = opt.get("runs", {})
    if runs:
        el += H("Optimisation comparison")
        rows = [["Method", "Status", "Exposure", "Improvement", "Cost / budget", "Time (s)"]]
        for m, r in runs.items():
            rows.append([m, r.get("status", "—"), f"{r.get('exposure', float('nan')):.1f}" if r.get("exposure") is not None else "—",
                         f"{r.get('improvement_pct', 0):.2f}%" if r.get("improvement_pct") is not None else "—",
                         f"{r.get('resource_cost', 0):.0f} / {r.get('budget', 0):.0f}",
                         f"{r.get('computation_time_s', 0):.3f}"])
        el.append(table(rows))
        best = runs.get("milp") if runs.get("milp", {}).get("assignments") else runs.get("greedy")
        if best and best.get("assignments"):
            el += H(f"Recommended interventions ({best['method']})")
            el.append(table([["Segment", "Intervention", "Window (h)", "Cost", "Benefit"]] +
                            [[a["segment_id"], a["intervention_label"], f"{a['start_h']:.1f}–{a['end_h']:.1f}",
                              f"{a['resource_cost']:.0f}", f"{a['modelled_benefit']:.1f}"] for a in best["assignments"][:20]]))
    el += H("Methods")
    el += [Paragraph("• " + m, body) for m in METHODS]
    el += H("Assumptions and limitations")
    el += [Paragraph("• " + m, body) for m in LIMITATIONS]
    doc.build(el)
    return buf.getvalue()


# ============================================================================ plain-language user report
LEVEL_COLORS = {"low": "#5E8C6A", "moderate": "#C9A227", "high": "#C56D43", "critical": "#752E32"}


def user_pdf(sim: dict, result: dict, opt: dict) -> bytes:
    """Readable report for ordinary users: no model parameters, solver details or IDs."""
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import CondPageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    from .plain import plain_summary

    ps = plain_summary(result, opt)
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=20 * mm, rightMargin=20 * mm, topMargin=18 * mm,
                            bottomMargin=18 * mm, title="VisibilitySim road conditions")
    ss = getSampleStyleSheet()
    h1 = ParagraphStyle("h1", parent=ss["Heading1"], fontName="Helvetica-Bold", fontSize=20, leading=24,
                        textColor=colors.HexColor("#111A17"))
    h2 = ParagraphStyle("h2", parent=ss["Heading2"], fontName="Helvetica-Bold", fontSize=13,
                        textColor=colors.HexColor("#111A17"), spaceBefore=6)
    body = ParagraphStyle("b", parent=ss["BodyText"], fontSize=11, leading=15)
    small = ParagraphStyle("s", parent=body, fontSize=9, leading=12, textColor=colors.HexColor("#555555"))
    lvl = ps["overall"]["level"]
    band = ParagraphStyle("band", parent=body, fontName="Helvetica-Bold", fontSize=14, leading=18,
                          textColor=colors.white)

    def H(t):
        return [CondPageBreak(40 * mm), Paragraph(t, h2)]

    def tbl(rows, widths):
        t = Table(rows, colWidths=widths)
        t.setStyle(TableStyle([("FONT", (0, 0), (-1, -1), "Helvetica", 10), ("FONT", (0, 0), (-1, 0), "Helvetica-Bold", 10),
                               ("LINEBELOW", (0, 0), (-1, 0), 0.6, colors.HexColor("#111A17")),
                               ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F4F1E8")]),
                               ("VALIGN", (0, 0), (-1, -1), "TOP"), ("BOTTOMPADDING", (0, 0), (-1, -1), 5)]))
        return t

    def clock(t):
        try:
            return datetime.fromisoformat(t).strftime("%a %d %b %Y, %H:%M")
        except (TypeError, ValueError):
            return str(t or "—")

    el = [Paragraph("Road conditions report", h1),
          Paragraph(f"<b>{ps['place'] or 'Selected area'}</b>"
                    + (f"<br/><font size=9 color='#555555'>{ps['place_detail']}</font>" if ps.get("place_detail") else ""), body),
          Spacer(1, 4),
          Paragraph(f"Period analysed: {clock(ps['period']['from'])} to {clock(ps['period']['to'])} (local time) · "
                    f"report created {datetime.now(timezone.utc).strftime('%d %b %Y %H:%M UTC')}", small),
          Spacer(1, 10)]
    b = Table([[Paragraph(ps["overall"]["title"].upper(), band)], [Paragraph(ps["overall"]["text"], ParagraphStyle(
        "bt", parent=body, textColor=colors.white))]], colWidths=[170 * mm])
    b.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), colors.HexColor(LEVEL_COLORS[lvl])),
                           ("LEFTPADDING", (0, 0), (-1, -1), 10), ("TOPPADDING", (0, 0), (-1, -1), 6),
                           ("BOTTOMPADDING", (0, 0), (-1, -1), 6)]))
    el += [b, Spacer(1, 6), Paragraph("This shows the worst estimated conditions during the period.", small)]

    el += H("Road safety overview")
    c = ps["counts_peak"]
    el.append(tbl([["Roads analysed", "Lower risk", "Moderate", "High", "Critical"],
                   [str(ps["roads_analyzed"]), str(c["low"]), str(c["moderate"]), str(c["high"]), str(c["critical"])]],
                  [38 * mm, 33 * mm, 33 * mm, 33 * mm, 33 * mm]))
    el.append(Paragraph("Each road is counted by the highest estimated risk it reaches during the period.", small))
    if ps.get("lowest_visibility"):
        lv = ps["lowest_visibility"]
        el.append(Spacer(1, 6))
        el.append(Paragraph(f"Lowest estimated visibility: <b>{lv['text']}</b>"
                            + (f" on {lv['road']}" if lv.get("road") else "") + f" around {clock(lv['time'])}.", body))
    if ps.get("risk_window"):
        w = ps["risk_window"]
        el.append(Paragraph(f"Expected time of increased risk: <b>{clock(w['from'])}</b> to <b>{clock(w['to'])}</b>"
                            + (" (may continue after the period analysed)" if w["until_end"] else "") + ".", body))

    wn = ps.get("weather_now")
    if wn and wn["values"]:
        el += H(f"Weather at the start ({'past weather record' if wn['kind'] == 'historical' else 'forecast'}, Open-Meteo)")
        lab = {"temperature_c": ("Temperature", "°C"), "humidity_pct": ("Humidity", "%"), "wind_ms": ("Wind", "m/s"),
               "rain_mm": ("Rain", "mm/h"), "snowfall_cm": ("Snowfall", "cm/h"),
               "provider_visibility_m": ("Visibility (weather model)", "m")}
        rows = [["Item", "Value"]] + [[lab[k][0], f"{v:.1f} {lab[k][1]}"] for k, v in wn["values"].items() if k in lab]
        el.append(tbl(rows, [70 * mm, 100 * mm]))

    if ps["reasons"]:
        el += H("Why")
        el += [Paragraph("• " + r, body) for r in ps["reasons"]]

    top = [r for r in ps["roads"] if r["peak_level"] in ("high", "critical")][:15]
    if top:
        el += H("Roads that need attention")
        el.append(tbl([["Road", "Highest risk", "Lowest visibility", "Around"]] +
                      [[(r["name"] or f"Unnamed {r['road_kind'] or 'road'}")[:40], r["peak_level"].capitalize(),
                        (f"{r['min_visibility_m'] / 1000:.1f} km" if r["min_visibility_m"] >= 1000 else f"{r['min_visibility_m']} m"),
                        clock(r["peak_time"])] for r in top], [65 * mm, 30 * mm, 32 * mm, 43 * mm]))

    if ps["measures"]:
        el += H("Suggested safety measures (for road authorities)")
        el += [Paragraph(f"• {m['measure']} on {m['road'] or 'an unnamed road'}, {clock(m['from'])} – {clock(m['to'])}", body)
               for m in ps["measures"][:12]]
        el.append(Paragraph("These are planning suggestions from the model within a limited budget. "
                            "Nothing has been put in place on the road.", small))

    el += H("What you can do")
    el += [Paragraph("• " + a, body) for a in ps["advice"]]
    el += H("Where the data comes from")
    if ps["mode"] == "real":
        el += [Paragraph("• Roads: OpenStreetMap contributors (ODbL).", body),
               Paragraph("• Weather: Open-Meteo.com (CC BY 4.0), " +
                         ("historical weather records." if (wn or {}).get("kind") == "historical" else "weather forecast."), body)]
    else:
        el.append(Paragraph("• This was a practice scenario with generated roads and weather, not a real place.", body))
    el += [Paragraph("• Estimated visibility and road risk: VisibilitySim model.", body), Spacer(1, 8),
           Paragraph("<b>Important:</b> " + ps["disclaimer"], small)]
    doc.build(el)
    return buf.getvalue()


# ============================================================================ route finder
def route_csv(res: dict) -> bytes:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["route", "rank", "segment", "road", "start_km", "length_m", "arrival_local", "modelled_risk", "level",
                "modelled_visibility_m", "main_factor", "temperature_c", "humidity_pct", "wind_ms", "precip_mm_h",
                "snowfall_cm_h", "weather_point_distance_km"])
    for r in res["routes"]:
        if not r.get("evaluated"):
            w.writerow([r["name"], "", "", "NOT EVALUATED: " + r.get("unevaluated_reason", ""), "", "", "", "", "", "", "", "", "", "", "", "", ""])
            continue
        for s in r["segments"]:
            w.writerow([r["name"], r.get("rank"), s["id"], s["label"] or "", s["start_km"], s["length_m"], s["eta_local"], s["risk"],
                        s["level"], s["visibility_m"], s["factor_text"], s["temperature_c"], s["humidity_pct"], s["wind_ms"],
                        "" if s["precip_mm_h"] is None else s["precip_mm_h"], "" if s["snowfall_cm_h"] is None else s["snowfall_cm_h"],
                        s["weather_point_km"]])
    return buf.getvalue().encode()


def route_pdf(sim: dict, res: dict) -> bytes:
    """Readable route comparison for travellers."""
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import mm
    from reportlab.platypus import CondPageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm,
                            bottomMargin=16 * mm, title="VisibilitySim safest route")
    ss = getSampleStyleSheet()
    h1 = ParagraphStyle("h1", parent=ss["Heading1"], fontName="Helvetica-Bold", fontSize=19, textColor=colors.HexColor("#0B1B2E"))
    h2 = ParagraphStyle("h2", parent=ss["Heading2"], fontName="Helvetica-Bold", fontSize=13, textColor=colors.HexColor("#0B1B2E"))
    body = ParagraphStyle("b", parent=ss["BodyText"], fontSize=10.5, leading=14)
    small = ParagraphStyle("s", parent=body, fontSize=8.8, leading=11.5, textColor=colors.HexColor("#555555"))

    def H(t):
        return [CondPageBreak(40 * mm), Paragraph(t, h2)]

    def hm(s):
        h, m = divmod(int(round(s / 60)), 60)
        return f"{h} h {m:02d} min" if h else f"{m} min"

    best = next(r for r in res["routes"] if r["index"] == res["recommended"])
    el = [Paragraph(f"{res['origin']['name']} → {res['destination']['name']}", h1),
          Paragraph(f"Departure {res['departure_local'].replace('T', ' ')} (local) · "
                    f"{'past weather replay' if res['weather_mode'] == 'historical' else 'weather forecast'} · routes by "
                    f"{res['routing']['provider_name']} · created {datetime.now(timezone.utc).strftime('%d %b %Y %H:%M UTC')}", small),
          Spacer(1, 8), Paragraph(f"<b>Recommended: {best['name']}</b>, lowest estimated winter-related risk among the "
                                  f"{len([r for r in res['routes'] if r.get('evaluated')])} evaluated route(s).", body),
          Paragraph(res["explanation"], body)]
    if res.get("single_route_note"):
        el.append(Paragraph(res["single_route_note"], small))
    for n in res.get("notes", []):
        el.append(Paragraph(n, small))
    el += H("Route comparison")
    rows = [["Route", "Distance", "Time", "Winter risk", "High-risk road", "Lowest visibility"]]
    for r in sorted(res["routes"], key=lambda r: r.get("rank") or 99):
        if not r.get("evaluated"):
            rows.append([r["name"], f"{r['distance_m'] / 1000:.0f} km", hm(r["duration_s"]), "not evaluated", "—", "—"])
            continue
        m = r["metrics"]
        rows.append([r["name"] + (" (recommended)" if r["index"] == res["recommended"] else ""), f"{r['distance_m'] / 1000:.0f} km",
                     hm(r["duration_s"]), r["overall_level"].capitalize() + f" (score {r['score']:.0f})", f"{m['high_km']:.1f} km",
                     f"{m['min_visibility_m']} m" if m["min_visibility_m"] < 1000 else f"{m['min_visibility_m'] / 1000:.1f} km"])
    t = Table(rows, colWidths=[38 * mm, 22 * mm, 24 * mm, 34 * mm, 28 * mm, 28 * mm])
    t.setStyle(TableStyle([("FONT", (0, 0), (-1, -1), "Helvetica", 9), ("FONT", (0, 0), (-1, 0), "Helvetica-Bold", 9),
                           ("LINEBELOW", (0, 0), (-1, 0), 0.6, colors.black),
                           ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#EEF6F9")])]))
    el.append(t)
    el.append(Paragraph("Distance and time come from the routing service. Risk and visibility are VisibilitySim model "
                        "estimates at the time you would reach each section.", small))
    el += H("What should you do?")
    el += [Paragraph(f"<b>{a['title']}</b>: {a['text']}", body) for a in best.get("advice", [])]
    if best.get("windows"):
        el += H(f"Sections to watch on {best['name']}")
        el += [Paragraph(f"km {w['from_km']:.0f}–{w['to_km']:.0f}{' (' + ', '.join(w['names']) + ')' if w['names'] else ''}: "
                         f"{w['worst']} estimated risk around {w['from_local'][11:16]}–{w['to_local'][11:16]}, lowest visibility "
                         f"about {w['min_visibility_m']} m", body) for w in best["windows"]]
    el += H("How this was calculated")
    el += [Paragraph("• " + a, small) for a in res.get("assumptions", [])]
    el.append(Paragraph(f"• Route score: {res['aggregation']['formula']} (a_high {res['aggregation']['a_high']}, "
                        f"a_crit {res['aggregation']['a_crit']}, a_peak {res['aggregation']['a_peak']}).", small))
    el.append(Paragraph("Routes: " + (res["routing"].get("licence") or res["routing"]["provider_name"]) +
                        ". Weather data by Open-Meteo.com (CC BY 4.0).", small))
    doc.build(el)
    return buf.getvalue()
