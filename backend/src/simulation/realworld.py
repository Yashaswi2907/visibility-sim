"""Real-world mode: OpenStreetMap road graph + Open-Meteo weather → the existing fog/risk engine.

What is REAL (from providers): road geometry and tags, segment lengths (geodesic), terrain
elevation (Copernicus DEM via Open-Meteo), and the hourly weather series (forecast or reanalysis)
for the provider grid cells covering the region.

What is MODELLED (VisibilitySim): sub-hourly interpolation, optional elevation adjustment of
temperature/dew point, fog concentration, visibility, road wetness, risk and hazard forecasts,
and optimiser recommendations. Fog is never declared "observed": weather alone cannot prove fog
is on a road.
"""
from __future__ import annotations

import time
from datetime import datetime, timedelta, timezone
from typing import Literal

import networkx as nx
import numpy as np
from pydantic import BaseModel, ConfigDict, Field, model_validator

from ..environment.weather import Environment, dew_point_magnus
from ..geo.geodesy import LocalFrame
from ..geo.regions import DEFAULT_CLASSES, Region
from ..geo.roads import ROAD_DATA_SOURCE, RoadGraphGeo, build_road_graph, segment_neighbors
from ..geo.weather_data import WeatherDataset, assign_segments, parse_openmeteo, sample_points
from ..risk.hazard import analyze_future
from ..risk.scoring import RiskThresholds, RiskWeights, geometry_hazard, risk_score, road_hazard, visibility_hazard
from ..risk.visibility import BETA_CLEAR, K_FOG, visibility_m
from .engine import SimulationOutput, serialize
from .fog import build_operator, formation_signal, step_fog
from .road_graph import RoadNetwork

ELEVATION_SOURCE = "Open-Meteo Elevation API (Copernicus DEM GLO-90, 90 m)"
ASSUMED_SPEED_KMH = {"motorway": 100, "trunk": 80, "primary": 60, "secondary": 50, "tertiary": 40,
                     "unclassified": 40, "residential": 30}
LAPSE_T = -6.5   # °C per km, standard environmental lapse rate (modelled adjustment)
LAPSE_TD = -2.0  # °C per km, typical dew-point lapse rate (modelled adjustment)


class RealModelParams(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rh_threshold_pct: float = Field(85.0, ge=50, le=99)
    tau_c: float = Field(1.5, gt=0, le=10)
    formation_strength: float = Field(0.6, ge=0, le=5)
    dissipation_rate: float = Field(0.15, ge=0, le=5)
    diffusion_coeff: float = Field(0.3, ge=0, le=5)
    advection_coupling: float = Field(0.1, ge=0, le=1)
    washout_per_mm: float = Field(0.5, ge=0, le=5, description="extra fog removal per mm/h of precipitation")
    elevation_adjustment: bool = True


class LocationInfo(BaseModel):
    model_config = ConfigDict(extra="ignore")
    name: str | None = Field(None, max_length=200)
    display_name: str | None = Field(None, max_length=400)
    lat: float | None = None
    lon: float | None = None
    country: str | None = None
    region: str | None = None
    source: str | None = None


FORECAST_HORIZON_H = 96   # how far ahead the simple flow may start (Open-Meteo provides more)


class RealWorldConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mode: Literal["real"] = "real"
    scenario_id: str | None = None
    scenario_name: str = "Real-world"
    location: LocationInfo = Field(default_factory=LocationInfo)
    region: Region
    road_classes: list[str] = Field(default_factory=lambda: list(DEFAULT_CLASSES))
    weather_mode: Literal["forecast", "historical"] = "forecast"
    start_date: str | None = None
    start_hour: int = Field(0, ge=0, le=23)
    # forecast mode only: start later than "now", as local wall-clock time of the selected place (YYYY-MM-DDTHH:MM)
    forecast_start_local: str | None = None
    # simple user flow: if the area has too many roads, drop the minor classes (from the same download)
    auto_reduce_classes: bool = False
    duration_h: float = Field(12, ge=1, le=48)
    time_step_min: int = Field(10, ge=5, le=60)
    decision_period_min: int = Field(60, ge=10, le=240)
    resource_budget: float = Field(40, ge=0, le=10_000)
    optimizer: Literal["none", "greedy", "milp", "both"] = "both"
    seed: int = 0
    model: RealModelParams = Field(default_factory=RealModelParams)

    @model_validator(mode="after")
    def _check(self) -> "RealWorldConfig":
        if self.weather_mode == "historical":
            if not self.start_date:
                raise ValueError("historical replay needs start_date (YYYY-MM-DD)")
            d = datetime.fromisoformat(self.start_date).date()
            if d < datetime(1950, 1, 1).date():
                raise ValueError("historical data starts in 1950")
            if d > (datetime.now(timezone.utc) - timedelta(days=2)).date():
                raise ValueError("historical replay needs a date at least 2 days in the past "
                                 "(use forecast mode for current conditions)")
        if self.forecast_start_local is not None:
            if self.weather_mode != "forecast":
                raise ValueError("forecast_start_local is only used in forecast mode")
            try:
                fs = datetime.fromisoformat(self.forecast_start_local)
            except ValueError:
                raise ValueError("forecast_start_local must look like 2026-12-21T06:00") from None
            now = datetime.now(timezone.utc).replace(tzinfo=None)
            # local time of the place is within UTC-12..UTC+14 of now
            if fs < now - timedelta(hours=14) or fs > now + timedelta(hours=14 + FORECAST_HORIZON_H - self.duration_h):
                raise ValueError(f"forecast start must be between now and about {FORECAST_HORIZON_H // 24} days ahead "
                                 "(minus the analysis duration)")
            self.forecast_start_local = fs.strftime("%Y-%m-%dT%H:%M")
        if self.decision_period_min < self.time_step_min:
            raise ValueError("decision_period_min must be >= time_step_min")
        return self

    @property
    def end_date(self) -> str | None:
        if self.weather_mode != "historical" or not self.start_date:
            return None
        start = datetime.fromisoformat(self.start_date) + timedelta(hours=self.start_hour)
        return (start + timedelta(hours=self.duration_h + 1)).date().isoformat()

    def weather_request(self) -> dict:
        s, w, n, e = self.region.bounds
        pts = sample_points(self.region.centroid, self.region.extent_m, (s, w, n, e))
        if self.weather_mode == "historical":
            return {"mode": "historical", "points": pts, "start_date": self.start_date, "end_date": self.end_date}
        if self.forecast_start_local:
            return {"mode": "forecast", "points": pts, "forecast_hours": FORECAST_HORIZON_H + 24}
        return {"mode": "forecast", "points": pts, "forecast_hours": int(min(72, self.duration_h + 3))}


# ----------------------------------------------------------------------------- helpers

def _interp_series(times_h_src: np.ndarray, vals: np.ndarray, times_h_dst: np.ndarray, name: str,
                   max_gap_h: float = 3.0) -> np.ndarray:
    """Linear interpolation in time; NaN gaps up to `max_gap_h` are bridged, longer gaps are an error."""
    v = np.asarray(vals, dtype=float)
    ok = np.isfinite(v)
    if not ok.any():
        raise ValueError(f"'{name}' is unavailable from the provider for this period")
    tv = times_h_src[ok]
    for t in times_h_dst:
        j = np.searchsorted(tv, t)
        lo = tv[j - 1] if j > 0 else None
        hi = tv[j] if j < len(tv) else None
        if (lo is None or hi is None) and not np.isclose(t, tv[min(j, len(tv) - 1)]):
            raise ValueError(f"'{name}' does not cover the whole simulation window")
        if lo is not None and hi is not None and hi - lo > max_gap_h + 1e-9:
            raise ValueError(f"'{name}' has a data gap longer than {max_gap_h:.0f} h")
    return np.interp(times_h_dst, tv, v[ok])


def _rh_from(t, td):
    b, c = 17.62, 243.12
    return np.clip(100.0 * np.exp(b * td / (c + td) - b * t / (c + t)), 1.0, 100.0)


def _window(ds: WeatherDataset, cfg: RealWorldConfig) -> datetime:
    """Local start time of the simulation."""
    if cfg.weather_mode == "historical":
        return datetime.fromisoformat(cfg.start_date) + timedelta(hours=cfg.start_hour)  # type: ignore[arg-type]
    if cfg.forecast_start_local:
        return datetime.fromisoformat(cfg.forecast_start_local)
    if ds.current:
        cur = datetime.fromisoformat(ds.current[0]["time"])
        return cur.replace(minute=0, second=0, microsecond=0)
    return datetime.fromisoformat(ds.times_local[0])


# ----------------------------------------------------------------------------- main entry

# minor classes first; the main classes are dropped last
REDUCE_ORDER = ["residential", "unclassified", "tertiary_link", "secondary_link", "tertiary", "primary_link",
                "secondary", "trunk_link", "motorway_link", "primary"]


def prepare_inputs(cfg: RealWorldConfig, providers, refresh_roads: bool = False) -> dict:
    """Fetch (or reuse cached) roads, elevation and weather. Raises ProviderError on failure."""
    from ..geo.regions import overpass_query

    roads = providers.overpass(overpass_query(cfg.region, cfg.road_classes), cfg.region.region_id, cfg.road_classes,
                               refresh=refresh_roads)
    elements = roads["elements"]
    used = list(cfg.road_classes)
    try:
        rg = build_road_graph(elements, cfg.region)
    except ValueError as e:
        if not (cfg.auto_reduce_classes and "road segments (limit" in str(e)):
            raise
        rg = None
        for drop in REDUCE_ORDER:
            if drop not in used or len(used) <= 1:
                continue
            used = [c for c in used if c != drop]
            elements = [el for el in roads["elements"] if (el.get("tags") or {}).get("highway") in used]
            try:
                rg = build_road_graph(elements, cfg.region)
                break
            except ValueError as e2:
                if "road segments (limit" not in str(e2):
                    raise
        if rg is None:
            raise ValueError("this area has too many main roads to analyse at once; choose a smaller area") from None
    pts = []
    for s in rg.segments:
        pts += [s.coords[0], s.midpoint, s.coords[-1]]
    try:
        elev = providers.elevation(pts)
        elev_err = None
    except Exception as e:  # noqa: BLE001 - elevation is optional: marked unavailable, never invented
        elev, elev_err = [None] * len(pts), getattr(e, "message", str(e))
    wr = cfg.weather_request()
    weather = providers.weather(wr["mode"], wr["points"], start_date=wr.get("start_date"), end_date=wr.get("end_date"),
                                forecast_hours=wr.get("forecast_hours", 48))
    return {"roads": {**{k: roads[k] for k in ("source", "endpoint", "osm_base", "_cache") if k in roads},
                      "elements": elements, "classes_requested": list(cfg.road_classes), "classes_used": used},
            "elevation": {"values": elev, "error": elev_err, "source": ELEVATION_SOURCE},
            "weather": weather, "weather_points": wr["points"],
            "prepared_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}


def run_real(cfg: RealWorldConfig, inputs: dict, thresholds: RiskThresholds = RiskThresholds(),
             weights: RiskWeights = RiskWeights(), rg: RoadGraphGeo | None = None,
             frame: LocalFrame | None = None, start_local: datetime | None = None) -> dict:
    """Shared real-world engine. Area checks pass OSM elements; route analysis passes a pre-built road graph
    (`rg`), its own local frame and the simulation start time. The fog, visibility and risk code is identical."""
    t_start = time.perf_counter()
    p = cfg.model
    if rg is None:
        rg = build_road_graph(inputs["roads"]["elements"], cfg.region)
    n = len(rg.segments)
    frame = frame or LocalFrame(*cfg.region.centroid)
    ev = inputs["elevation"]["values"]
    seg_elev = [(ev[3 * i], ev[3 * i + 1], ev[3 * i + 2]) for i in range(n)] if ev else [(None,) * 3] * n
    have_elev = all(z is not None for tri in seg_elev for z in tri)

    # ---------------------------------------------------------------- weather → time grid
    ds = parse_openmeteo(inputs["weather"], [tuple(x) for x in inputs["weather_points"]])
    start_local = start_local or _window(ds, cfg)
    t0 = datetime.fromisoformat(ds.times_local[0])
    src_h = np.array([(datetime.fromisoformat(t) - t0).total_seconds() / 3600 for t in ds.times_local])
    off_h = (start_local - t0).total_seconds() / 3600
    dt_h = cfg.time_step_min / 60
    steps = int(round(cfg.duration_h / dt_h)) + 1
    sim_h = off_h + np.arange(steps) * dt_h
    if sim_h[-1] > src_h[-1] + 1e-9 or sim_h[0] < src_h[0] - 1e-9:
        raise ValueError(f"weather data covers {ds.times_local[0]} – {ds.times_local[-1]} (local); the simulation "
                         f"window starting {start_local.isoformat(timespec='minutes')} for {cfg.duration_h} h is not covered")
    G = len(ds.grid)
    H = ds.hourly

    def grid_series(var: str, required: bool = True):
        if var not in H or not np.isfinite(H[var]).any():
            if required:
                raise ValueError(f"'{var}' is unavailable from the provider")
            return None
        return np.vstack([_interp_series(src_h, H[var][g], sim_h, var) for g in range(G)])  # (G, T)

    T_g = grid_series("temperature_2m")
    Td_g = grid_series("dew_point_2m", required=False)
    RH_g = grid_series("relative_humidity_2m", required=False)
    derived: list[str] = []
    if Td_g is None and RH_g is None:
        raise ValueError("neither dew point nor relative humidity is available; fog cannot be modelled")
    if Td_g is None:
        Td_g = dew_point_magnus(T_g, np.clip(RH_g, 1, 100))
        derived.append("dew point derived from temperature and humidity (Magnus)")
    if RH_g is None:
        RH_g = _rh_from(T_g, Td_g)
        derived.append("relative humidity derived from temperature and dew point (Magnus)")
    WS_g = grid_series("wind_speed_10m")
    wd = H["wind_direction_10m"] if "wind_direction_10m" in H else None
    if wd is None or not np.isfinite(wd).any():
        raise ValueError("'wind_direction_10m' is unavailable from the provider")
    rad = np.radians(wd)
    U_g = np.vstack([_interp_series(src_h, np.sin(rad[g]), sim_h, "wind_direction_10m") for g in range(G)])
    V_g = np.vstack([_interp_series(src_h, np.cos(rad[g]), sim_h, "wind_direction_10m") for g in range(G)])
    PR_g = grid_series("precipitation", required=False)
    SN_g = grid_series("snowfall", required=False)
    SD_g = grid_series("snow_depth", required=False)
    VIS_g = H.get("visibility")

    mids = [s.midpoint for s in rg.segments]
    gidx, gdist, method = assign_segments(mids, ds)
    gi = np.array(gidx)

    # per-segment (T, n) arrays straight from the assigned cell
    temp = T_g[gi].T.copy()
    td = Td_g[gi].T.copy()
    rh = RH_g[gi].T.copy()
    wind = np.clip(WS_g[gi].T, 0, 60)
    # network-wide wind direction (circular mean over cells) for the advection operator
    wdir = (np.degrees(np.arctan2(U_g.mean(axis=0), V_g.mean(axis=0))) + 360) % 360

    # ---------------------------------------------------------------- modelled elevation adjustment
    seg_mid_z = np.array([tri[1] if tri[1] is not None else np.nan for tri in seg_elev])
    grid_z = np.array([g.elevation_m if g.elevation_m is not None else np.nan for g in ds.grid])[gi]
    adjusted = bool(p.elevation_adjustment and have_elev and np.isfinite(grid_z).all())
    if adjusted:
        dz_km = (seg_mid_z - grid_z) / 1000.0
        temp = temp + LAPSE_T * dz_km[None, :]
        td = np.minimum(td + LAPSE_TD * dz_km[None, :], temp)
        rh = _rh_from(temp, td)

    # ---------------------------------------------------------------- network in local metres
    node_ids = {k: i for i, k in enumerate(rg.nodes)}
    Gx = nx.Graph()
    for k, (la, lo) in rg.nodes.items():
        x, y = frame.to_xy(la, lo)
        Gx.add_node(node_ids[k], x=float(x), y=float(y), z=0.0)
    polylines, midxy, zs, grades = [], [], [], []
    for i, s in enumerate(rg.segments):
        lat = np.array([c[0] for c in s.coords])
        lon = np.array([c[1] for c in s.coords])
        x, y = frame.to_xy(lat, lon)
        z0, zm, z1 = seg_elev[i]
        if have_elev:
            frac = np.concatenate([[0], np.cumsum(np.hypot(np.diff(x), np.diff(y)))])
            frac = frac / frac[-1] if frac[-1] > 0 else frac
            z = np.interp(frac, [0, 0.5, 1], [z0, zm, z1])
            grades.append(abs(z1 - z0) / s.length_m)
            zs.append(zm)
        else:
            z = np.zeros_like(x)
            grades.append(0.0)
            zs.append(0.0)
        polylines.append(np.column_stack([x, y, z]))
        mx, my = frame.to_xy(*s.midpoint)
        midxy.append([float(mx), float(my)])
        Gx.nodes[node_ids[s.start_node]]["z"] = float(z[0])
        Gx.nodes[node_ids[s.end_node]]["z"] = float(z[-1])
    neighbors = segment_neighbors(rg)
    speed_kmh, speed_src = [], []
    for s in rg.segments:
        if s.attrs.get("provider_speed_kmh"):
            speed_kmh.append(float(s.attrs["provider_speed_kmh"]))
            speed_src.append("average speed from the routing provider's travel time")
        elif s.attrs["maxspeed_kmh"]:
            speed_kmh.append(float(s.attrs["maxspeed_kmh"]))
            speed_src.append("osm maxspeed tag")
        else:
            cls = (s.attrs["road_class"] or "unclassified").replace("_link", "")
            speed_kmh.append(float(ASSUMED_SPEED_KMH.get(cls, 40)) * (0.8 if "_link" in (s.attrs["road_class"] or "") else 1))
            speed_src.append("ASSUMED from road class (no maxspeed tag)")
    cat = ["high" if v >= 80 else "medium" if v >= 50 else "low" for v in speed_kmh]
    curv = np.array([s.attrs["sinuosity_curvature"] for s in rg.segments])
    all_xy = np.vstack([pl[:, :2] for pl in polylines])
    net = RoadNetwork(Gx, [s.segment_id for s in rg.segments],
                      [(node_ids[s.start_node], node_ids[s.end_node]) for s in rg.segments],
                      np.array(midxy), np.array([s.length_m for s in rg.segments]), np.array(zs), curv,
                      np.array(grades), np.full(n, 0.1), [s.attrs["road_class"] or "unclassified" for s in rg.segments],
                      cat, polylines, neighbors,
                      (float(all_xy[:, 0].min()), float(all_xy[:, 1].min()), float(all_xy[:, 0].max()), float(all_xy[:, 1].max())))

    # ---------------------------------------------------------------- fog model on the real graph
    op = build_operator(net.midpoints, net.neighbors, net.lengths_m)
    S = formation_signal(rh, temp, td, p.rh_threshold_pct, p.tau_c)
    precip = PR_g[gi].T if PR_g is not None else None
    snow = SN_g[gi].T if SN_g is not None else None
    sdep = SD_g[gi].T if SD_g is not None else None
    F = np.zeros((steps, n))
    vis_init = None
    if VIS_g is not None and np.isfinite(VIS_g).any():
        v0 = np.array([_interp_series(src_h, VIS_g[g], sim_h[:1], "visibility")[0] for g in range(G)])[gi]
        F[0] = np.clip((3.912 / np.maximum(v0, 10.0) - BETA_CLEAR) / K_FOG, 0.0, 1.0)
        vis_init = "fog at t0 initialised from Open-Meteo model visibility (a weather-model output, not an observation)"
    for k in range(1, steps):
        lam = p.dissipation_rate + (p.washout_per_mm * precip[k - 1] if precip is not None else 0.0)
        F[k] = step_fog(F[k - 1], op, dt_h, S[k - 1], wind[k - 1], float(wdir[k - 1]), p.diffusion_coeff,
                        p.formation_strength, lam, p.advection_coupling)
    vis = visibility_m(F)
    wet = np.full((steps, n), 0.10)
    if precip is not None:
        wet += 0.6 * np.clip(precip / 2.0, 0, 1)
    if snow is not None:
        wet += 0.7 * np.clip(snow / 0.5, 0, 1)
    if sdep is not None:
        wet += 0.2 * (sdep > 0.01)
    wet = np.clip(wet + 0.35 * F + 0.25 * np.clip((rh - 90.0) / 10.0, 0, 1), 0, 1)
    h_vis = visibility_hazard(vis, thresholds)
    h_road = road_hazard(wet, temp)
    h_geom = geometry_hazard(curv, np.array(grades), np.array(speed_kmh))
    risk = risk_score(h_vis, h_road, np.broadcast_to(h_geom, (steps, n)), weights)
    hazard = analyze_future(risk, vis, sim_h - sim_h[0], net.segment_ids, 0, thresholds.high)

    env = Environment(sim_h - sim_h[0], temp, rh, td, wind, wdir)
    out = SimulationOutput(net, env, F, S, vis, wet, h_vis, h_road, h_geom, risk, hazard, time.perf_counter() - t_start)
    result = serialize(out, cfg, thresholds)

    # ---------------------------------------------------------------- geographic + provenance extras
    for i, seg in enumerate(result["network"]["segments"]):
        s = rg.segments[i]
        seg.update({
            "osm_id": s.osm_id, "osm_url": f"https://www.openstreetmap.org/way/{s.osm_id}",
            "road_name": s.attrs["road_name"], "road_ref": s.attrs["road_ref"], "road_class": s.attrs["road_class"],
            "speed_kmh": speed_kmh[i], "speed_source": speed_src[i], "maxspeed_raw": s.attrs["maxspeed_raw"],
            "surface": s.attrs["surface"], "bridge": s.attrs["bridge"], "tunnel": s.attrs["tunnel"],
            "oneway": s.attrs["oneway"], "lanes": s.attrs["lanes"], "start_node": s.start_node, "end_node": s.end_node,
            "latlon": [[round(a, 7), round(b, 7)] for a, b in s.coords],
            "midpoint_latlon": [round(s.midpoint[0], 7), round(s.midpoint[1], 7)],
            "elevation_m": None if seg_elev[i][1] is None else round(seg_elev[i][1], 1),
            "elevation_source": ELEVATION_SOURCE if have_elev else "unavailable",
            "grade": round(grades[i], 4) if have_elev else None,
            "weather_grid_index": gidx[i], "weather_grid_distance_m": round(gdist[i], 1),
        })
    times_local = [(start_local + timedelta(hours=float(h - sim_h[0]))).isoformat(timespec="minutes") for h in sim_h]
    assumptions = [
        "Fog concentration, visibility, road wetness and risk are MODELLED by VisibilitySim; they are not observations.",
        f"Weather is assigned per segment by {method}.",
        "Hourly provider values are linearly interpolated to the simulation time step (wind direction via its vector components).",
        vis_init or "No visibility/fog observation was available at the start time, so fog starts at zero and forms "
                    "only where the model's formation driver is active (spin-up).",
    ]
    if adjusted:
        assumptions.append(f"MODELLED elevation adjustment: temperature {LAPSE_T} °C/km and dew point {LAPSE_TD} °C/km "
                           "relative to the provider grid-cell elevation; humidity recomputed (Magnus).")
    elif not have_elev:
        assumptions.append("Elevation unavailable: terrain treated as flat, grade = 0, no elevation adjustment.")
    if precip is None:
        assumptions.append("Precipitation unavailable: rain wetness and fog washout terms omitted.")
    if snow is None:
        assumptions.append("Snowfall unavailable: snow wetness term omitted.")
    assumptions += derived
    req, used = inputs["roads"].get("classes_requested"), inputs["roads"].get("classes_used")
    if req and used and set(used) != set(req):
        assumptions.append("This area has many roads, so only the main road types were analysed: "
                           + ", ".join(c.replace("_", " ") for c in used) + ".")
    assumptions.append("Speed limits come from OSM `maxspeed` where tagged; otherwise a value ASSUMED from road class is used "
                       "for the geometry hazard and is labelled as such.")
    result["mode"] = "real"
    result["geo"] = {
        "origin": {"lat": frame.lat0, "lon": frame.lon0, "projection": "local equirectangular (east/north metres)"},
        "location": cfg.location.model_dump(), "region": cfg.region.summary(),
        "road_data": {"source": ROAD_DATA_SOURCE, "endpoint": inputs["roads"].get("endpoint"),
                      "osm_base": inputs["roads"].get("osm_base"), "cache": inputs["roads"].get("_cache"),
                      "stats": rg.stats, "licence": "ODbL 1.0 — © OpenStreetMap contributors",
                      "classes_used": inputs["roads"].get("classes_used") or list(cfg.road_classes)},
        "elevation": {"source": ELEVATION_SOURCE, "available": have_elev, "error": inputs["elevation"].get("error")},
        "nodes": [{"id": k, "lat": v[0], "lon": v[1]} for k, v in rg.nodes.items()],
    }
    result["weather"] = {**ds.to_dict(), "assignment_method": method, "start_time_local": times_local[0],
                         "times_local_sim": times_local}
    result["series_provenance"] = {
        "temperature_c": "REAL (provider)" + (" + MODELLED elevation adjustment" if adjusted else ""),
        "relative_humidity_pct": "REAL (provider)" + (" + MODELLED elevation adjustment" if adjusted else ""),
        "dew_point_c": "REAL (provider)" + (" + MODELLED elevation adjustment" if adjusted else ""),
        "wind_speed_ms": "REAL (provider)", "wind_dir_deg": "REAL (provider, network mean)",
        "fog": "MODELLED", "formation_signal": "MODELLED", "visibility_m": "MODELLED", "road_wetness": "MODELLED",
        "risk": "MODELLED", "h_visibility": "MODELLED", "h_road": "MODELLED",
    }
    result["assumptions"] = assumptions
    result["summary"]["location"] = cfg.location.name or cfg.region.label
    result["summary"]["weather_mode"] = cfg.weather_mode
    result["summary"]["start_time_local"] = times_local[0]
    result["summary"]["runtime_s"] = round(time.perf_counter() - t_start, 4)
    return result
