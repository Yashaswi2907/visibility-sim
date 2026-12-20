"""Modelled visibility (meteorological optical range) via Koschmieder's law.

    V = 3.912 / beta,     beta = beta_clear + k_f * F

Defaults: clear-air visibility 20 km, dense fog (F = 1) visibility 40 m.
This is a MODELLED ESTIMATE, not a measurement.
"""
from __future__ import annotations

import numpy as np

KOSCHMIEDER = 3.912
V_CLEAR_M = 20_000.0
V_DENSE_M = 40.0
BETA_CLEAR = KOSCHMIEDER / V_CLEAR_M
K_FOG = KOSCHMIEDER / V_DENSE_M - BETA_CLEAR
V_MIN_BOUND_M = 10.0


def extinction(fog: np.ndarray, beta_clear: float = BETA_CLEAR, k_f: float = K_FOG) -> np.ndarray:
    F = np.asarray(fog, dtype=float)
    if np.any(F < 0) or np.any(F > 1) or not np.all(np.isfinite(F)):
        raise ValueError("fog concentration must be finite and within [0, 1]")
    if beta_clear <= 0 or k_f < 0:
        raise ValueError("beta_clear must be > 0 and k_f >= 0")
    return beta_clear + k_f * F


def visibility_from_extinction(beta: np.ndarray) -> np.ndarray:
    b = np.asarray(beta, dtype=float)
    if np.any(b <= 0) or not np.all(np.isfinite(b)):
        raise ValueError("extinction coefficient must be positive and finite")
    return np.clip(KOSCHMIEDER / b, V_MIN_BOUND_M, V_CLEAR_M)


def visibility_m(fog: np.ndarray) -> np.ndarray:
    return visibility_from_extinction(extinction(fog))
