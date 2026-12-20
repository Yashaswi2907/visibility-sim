"""Modelled road hazard score (0-100). NOT an accident probability.

Risk = 100 * (w_v * H_visibility + w_m * H_road + w_g * H_geometry)
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np

CATEGORIES = ("Low", "Moderate", "High", "Critical")
HIGH_THRESHOLD = 50.0


@dataclass(frozen=True)
class RiskWeights:
    visibility: float = 0.65
    road: float = 0.20
    geometry: float = 0.15

    def validate(self) -> None:
        vals = (self.visibility, self.road, self.geometry)
        if any(v < 0 for v in vals):
            raise ValueError("risk weights must be non-negative")
        if abs(sum(vals) - 1.0) > 1e-9:
            raise ValueError("risk weights must sum to 1")


@dataclass(frozen=True)
class RiskThresholds:
    v_safe_m: float = 1000.0
    v_min_m: float = 50.0
    moderate: float = 25.0
    high: float = 50.0
    critical: float = 75.0

    def validate(self) -> None:
        if not (self.v_safe_m > self.v_min_m > 0):
            raise ValueError("require v_safe_m > v_min_m > 0")
        if not (0 < self.moderate < self.high < self.critical <= 100):
            raise ValueError("require 0 < moderate < high < critical <= 100")


def visibility_hazard(vis_m: np.ndarray, th: RiskThresholds = RiskThresholds()) -> np.ndarray:
    return np.clip((th.v_safe_m - np.asarray(vis_m, dtype=float)) / (th.v_safe_m - th.v_min_m), 0.0, 1.0)


def road_hazard(wetness: np.ndarray, temp_c: np.ndarray) -> np.ndarray:
    """Wet road hazard, amplified towards icing as temperature approaches/drops below 0 C."""
    ice = np.clip((2.0 - np.asarray(temp_c, dtype=float)) / 4.0, 0.0, 1.0)
    return np.clip(np.asarray(wetness, dtype=float) * (0.5 + 0.5 * ice), 0.0, 1.0)


def geometry_hazard(curvature: np.ndarray, grade: np.ndarray, speed_kmh: np.ndarray) -> np.ndarray:
    speed_n = np.clip((np.asarray(speed_kmh, dtype=float) - 40.0) / 60.0, 0.0, 1.0)
    grade_n = np.clip(np.asarray(grade, dtype=float) / 0.08, 0.0, 1.0)
    return np.clip(0.5 * np.asarray(curvature) + 0.25 * grade_n + 0.25 * speed_n, 0.0, 1.0)


def risk_score(h_vis, h_road, h_geom, w: RiskWeights = RiskWeights()) -> np.ndarray:
    w.validate()
    for h in (h_vis, h_road, h_geom):
        a = np.asarray(h)
        if np.any(a < 0) or np.any(a > 1):
            raise ValueError("hazard components must be normalised to [0, 1]")
    return np.clip(100.0 * (w.visibility * np.asarray(h_vis) + w.road * np.asarray(h_road)
                            + w.geometry * np.asarray(h_geom)), 0.0, 100.0)


def categorize(risk: np.ndarray | float, th: RiskThresholds = RiskThresholds()) -> np.ndarray:
    r = np.asarray(risk, dtype=float)
    idx = (r >= th.moderate).astype(int) + (r >= th.high).astype(int) + (r >= th.critical).astype(int)
    return np.array(CATEGORIES, dtype=object)[idx]
