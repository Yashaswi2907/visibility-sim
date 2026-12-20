"""End-to-end simulation pipeline (independent of the web layer)."""
from __future__ import annotations

import time
from dataclasses import dataclass

import numpy as np

from ..environment.weather import Environment, generate_environment
from ..risk.hazard import analyze_future
from ..risk.scoring import (RiskThresholds, RiskWeights, categorize, geometry_hazard, risk_score,
                            road_hazard, visibility_hazard)
from ..risk.visibility import visibility_m
from ..schemas.scenario import SimulationConfig
from .fog import build_operator, formation_signal, initial_fog, step_fog
from .road_graph import ROAD_SPEEDS_KMH, RoadNetwork, generate_road_network

ENGINE_VERSION = "1.0.0"


@dataclass
class SimulationOutput:
    net: RoadNetwork
    env: Environment
    fog: np.ndarray            # (T, n)
    formation: np.ndarray      # (T, n)
    visibility: np.ndarray     # (T, n)
    wetness: np.ndarray        # (T, n)
    h_vis: np.ndarray
    h_road: np.ndarray
    h_geom: np.ndarray         # (n,)
    risk: np.ndarray           # (T, n)
    hazard: list[dict]
    runtime_s: float


def run_simulation(cfg: SimulationConfig, thresholds: RiskThresholds = RiskThresholds(),
                   weights: RiskWeights = RiskWeights()) -> SimulationOutput:
    thresholds.validate()
    weights.validate()
    t0 = time.perf_counter()
    p = cfg.params
    net = generate_road_network(p.network_size, cfg.seed, p.elevation_variation_m, p.curvature_bias,
                                p.road_wetness_base)
    dt_h = cfg.time_step_min / 60.0
    env = generate_environment(net, p, cfg.duration_h, dt_h, cfg.seed)
    T, n = env.temp_c.shape

    op = build_operator(net.midpoints, net.neighbors, net.lengths_m)
    S = formation_signal(env.rh_pct, env.temp_c, env.dew_point_c, p.rh_threshold_pct, p.tau_c)
    F = np.zeros((T, n))
    F[0] = initial_fog(net.midpoints, net.bbox, p.initial_fog, p.initial_fog_center, p.initial_fog_radius)
    for k in range(1, T):
        F[k] = step_fog(F[k - 1], op, dt_h, S[k - 1], env.wind_speed_ms[k - 1], float(env.wind_dir_deg[k - 1]),
                        p.diffusion_coeff, p.formation_strength, p.dissipation_rate, p.advection_coupling)
    if np.any(F < 0) or np.any(F > 1):
        raise RuntimeError("fog solver produced values outside [0, 1]")

    vis = visibility_m(F)
    wet = np.clip(net.wetness_base[None, :] + 0.35 * F + 0.25 * np.clip((env.rh_pct - 90.0) / 10.0, 0, 1), 0, 1)
    speed = np.array([ROAD_SPEEDS_KMH[s] for s in net.speed_category], dtype=float)
    h_vis = visibility_hazard(vis, thresholds)
    h_road = road_hazard(wet, env.temp_c)
    h_geom = geometry_hazard(net.curvature, net.grade, speed)
    risk = risk_score(h_vis, h_road, np.broadcast_to(h_geom, (T, n)), weights)
    hazard = analyze_future(risk, vis, env.times_h, net.segment_ids, 0, thresholds.high)
    return SimulationOutput(net, env, F, S, vis, wet, h_vis, h_road, h_geom, risk, hazard,
                            time.perf_counter() - t0)


def _r(a: np.ndarray, nd: int) -> list:
    return np.round(a, nd).tolist()


def serialize(out: SimulationOutput, cfg: SimulationConfig, thresholds: RiskThresholds = RiskThresholds()) -> dict:
    """Full JSON-serialisable result. Time-series arrays are [time][segment]."""
    cats = categorize(out.risk, thresholds)
    final_counts = {c: int((cats[0] == c).sum()) for c in ("Low", "Moderate", "High", "Critical")}
    peak_cats = categorize(out.risk.max(axis=0), thresholds)
    return {
        "engine_version": ENGINE_VERSION,
        "config": cfg.model_dump(mode="json"),
        "network": out.net.to_dict(),
        "times_h": _r(out.env.times_h, 4),
        "series": {
            "temperature_c": _r(out.env.temp_c, 2),
            "relative_humidity_pct": _r(out.env.rh_pct, 2),
            "dew_point_c": _r(out.env.dew_point_c, 2),
            "wind_speed_ms": _r(out.env.wind_speed_ms, 2),
            "wind_dir_deg": _r(out.env.wind_dir_deg, 1),
            "fog": _r(out.fog, 4),
            "formation_signal": _r(out.formation, 4),
            "visibility_m": _r(out.visibility, 1),
            "road_wetness": _r(out.wetness, 3),
            "risk": _r(out.risk, 2),
            "h_visibility": _r(out.h_vis, 4),
            "h_road": _r(out.h_road, 4),
        },
        "h_geometry": _r(out.h_geom, 4),
        "hazard": out.hazard,
        "summary": {
            "segments": out.net.n,
            "steps": len(out.env.times_h),
            "mean_visibility_m": round(float(out.visibility.mean()), 1),
            "min_visibility_m": round(float(out.visibility.min()), 1),
            "max_risk": round(float(out.risk.max()), 2),
            "mean_risk": round(float(out.risk.mean()), 2),
            "current_category_counts": final_counts,
            "peak_category_counts": {c: int((peak_cats == c).sum()) for c in ("Low", "Moderate", "High", "Critical")},
            "segments_becoming_hazardous": [h["segment_id"] for h in out.hazard if h["becomes_hazardous_later"]],
            "runtime_s": round(out.runtime_s, 4),
        },
        "thresholds": {"v_safe_m": thresholds.v_safe_m, "v_min_m": thresholds.v_min_m,
                       "moderate": thresholds.moderate, "high": thresholds.high, "critical": thresholds.critical},
    }
