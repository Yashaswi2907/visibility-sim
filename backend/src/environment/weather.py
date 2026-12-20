"""Synthetic, seeded, spatially correlated environmental conditions.

Each variable follows an AR(1) process around a time-varying baseline:

    X(t) = mu(t) + phi * [X(t-1) - mu(t-1)] + sigma * sqrt(1 - phi^2) * eps(t)

eps(t) = L z(t), where L is the Cholesky factor of an exponential spatial
covariance exp(-d_ij / ell) between segment midpoints, so neighbouring segments
receive correlated perturbations. Humidity is in percent (0-100).
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from ..schemas.scenario import ScenarioParams
from ..simulation.road_graph import RoadNetwork

MAGNUS_B = 17.62
MAGNUS_C = 243.12  # deg C

T_BOUNDS = (-30.0, 15.0)
RH_BOUNDS = (5.0, 100.0)
WIND_BOUNDS = (0.0, 25.0)


def dew_point_magnus(temp_c: np.ndarray | float, rh_pct: np.ndarray | float) -> np.ndarray:
    """Magnus approximation (b=17.62, c=243.12 degC). RH in percent (0, 100]."""
    t = np.asarray(temp_c, dtype=float)
    rh = np.asarray(rh_pct, dtype=float)
    if np.any(rh <= 0) or np.any(rh > 100):
        raise ValueError("relative humidity must be in (0, 100] percent")
    gamma = np.log(rh / 100.0) + MAGNUS_B * t / (MAGNUS_C + t)
    return MAGNUS_C * gamma / (MAGNUS_B - gamma)


@dataclass
class Environment:
    times_h: np.ndarray          # (T,)
    temp_c: np.ndarray           # (T, n)
    rh_pct: np.ndarray           # (T, n)
    dew_point_c: np.ndarray      # (T, n)
    wind_speed_ms: np.ndarray    # (T, n)
    wind_dir_deg: np.ndarray     # (T,) network-wide, meteorological "from"


def spatial_cholesky(midpoints: np.ndarray, length_scale_m: float) -> np.ndarray:
    d = np.linalg.norm(midpoints[:, None, :] - midpoints[None, :, :], axis=-1)
    cov = np.exp(-d / length_scale_m) + 1e-8 * np.eye(len(midpoints))
    return np.linalg.cholesky(cov)


def _ar1(rng, mu: np.ndarray, phi: float, sigma: float, L: np.ndarray | None) -> np.ndarray:
    """mu: (T, n) or (T,). Returns same shape."""
    out = np.empty_like(mu)
    innov = sigma * np.sqrt(1 - phi ** 2)
    shape = mu.shape[1:]

    def eps():
        z = rng.standard_normal(shape)
        return L @ z if L is not None else z

    out[0] = mu[0] + sigma * eps()
    for t in range(1, len(mu)):
        out[t] = mu[t] + phi * (out[t - 1] - mu[t - 1]) + innov * eps()
    return out


def generate_environment(net: RoadNetwork, p: ScenarioParams, duration_h: float, dt_h: float,
                         seed: int) -> Environment:
    rng = np.random.default_rng(seed + 7919)
    steps = int(round(duration_h / dt_h)) + 1
    t = np.arange(steps) * dt_h
    n = net.n
    L = spatial_cholesky(net.midpoints, length_scale_m=1500.0)

    # Temperature baseline: diurnal cycle (minimum near 06:00 for a 00:00 start), trend, lapse rate.
    diurnal = -p.temp_diurnal_amp_c * np.cos(2 * np.pi * (t - 6.0) / 24.0 + np.pi)
    elev_term = p.lapse_rate_c_per_km * (net.elevation_m - 200.0) / 1000.0
    mu_T = p.base_temp_c + diurnal[:, None] + p.temp_trend_c_per_h * t[:, None] + elev_term[None, :]
    temp = np.clip(_ar1(rng, mu_T, phi=0.9, sigma=0.4, L=L), *T_BOUNDS)

    # Humidity: baseline + trend, slightly higher in valleys (cold-air pooling proxy).
    valley = -(net.elevation_m - net.elevation_m.mean()) / max(net.elevation_m.std(), 1.0)
    mu_RH = p.base_rh_pct + p.rh_trend_pct_per_h * t[:, None] + 1.0 * valley[None, :]
    rh = np.clip(_ar1(rng, mu_RH, phi=0.85, sigma=1.5, L=L), *RH_BOUNDS)

    # Wind: network-wide speed and direction (AR(1)) + correlated per-segment speed perturbation.
    var = p.wind_variability
    mu_ws = np.full(steps, p.wind_speed_ms)
    ws_global = _ar1(rng, mu_ws, phi=0.9, sigma=0.3 + 1.2 * var, L=None)
    ws_local = _ar1(rng, np.zeros((steps, n)), phi=0.8, sigma=0.25 + 0.5 * var, L=L)
    exposure = 1.0 + 0.3 * (net.elevation_m - net.elevation_m.mean()) / max(float(np.ptp(net.elevation_m)), 1.0)
    wind = np.clip((ws_global[:, None] + ws_local) * exposure[None, :], *WIND_BOUNDS)
    wd = (_ar1(rng, np.full(steps, p.wind_dir_deg), phi=0.95, sigma=4.0 + 25.0 * var, L=None)) % 360.0

    td = dew_point_magnus(temp, rh)
    for arr, name in ((temp, "temperature"), (rh, "humidity"), (wind, "wind"), (td, "dew point")):
        if not np.all(np.isfinite(arr)):
            raise ValueError(f"non-finite {name} generated")
    return Environment(t, temp, rh, td, wind, wd)
