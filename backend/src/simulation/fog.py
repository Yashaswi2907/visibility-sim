"""Fog formation and graph-based propagation.

Formation driver (simplified, NOT a full atmospheric model):

    S_i(t) = max(0, RH_i - RH0) / (100 - RH0) * exp(-|T_i - Td_i| / tau)      in [0, 1]

Propagation on the segment-adjacency graph, explicit upwind scheme:

    dF_i/dt = D * sum_j w_ij (F_j - F_i)                    (diffusion, symmetric w)
            + sum_j A_ji F_j - sum_j A_ij F_i - B_i F_i      (wind advection, upwind)
            + a * S_i * (1 - F_i)                            (formation, saturating)
            - lambda * F_i                                   (dissipation)

A_ij is the transfer rate from i to j: c_adv * u_i * cos+_ij * s_ij / d_ij, where
cos+_ij = max(0, cos theta_ij), theta_ij is the angle between the wind vector and
the direction i -> j, s_ij = cos+_ij / sum_k cos+_ik splits the outflow among the
downwind neighbours, and d_ij is the midpoint distance. c_adv (advection_coupling)
is the fraction of the wind speed at which the fog bank itself translates. B_i is the open-boundary loss when no neighbour lies
downwind. The solver sub-steps so that every explicit update is stable
(total outflow rate * dt_sub <= 0.9) and clamps F to [0, 1].
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np


def formation_signal(rh_pct: np.ndarray, temp_c: np.ndarray, dew_point_c: np.ndarray,
                     rh0_pct: float, tau_c: float) -> np.ndarray:
    if not (0 < rh0_pct < 100):
        raise ValueError("RH0 must be in (0, 100)")
    if tau_c <= 0:
        raise ValueError("tau must be positive")
    excess = np.maximum(0.0, np.asarray(rh_pct) - rh0_pct) / (100.0 - rh0_pct)
    return np.clip(excess * np.exp(-np.abs(np.asarray(temp_c) - np.asarray(dew_point_c)) / tau_c), 0.0, 1.0)


@dataclass
class GraphOperator:
    """Pre-computed geometric quantities for the fog solver."""
    pairs_i: np.ndarray     # directed neighbour pairs (i -> j)
    pairs_j: np.ndarray
    dist_km: np.ndarray     # midpoint distance per pair
    unit_ij: np.ndarray     # (m, 2) unit vectors from i to j
    w: np.ndarray           # symmetric diffusion weight per pair (row sums <= 1)
    lengths_km: np.ndarray  # (n,)
    n: int


def build_operator(midpoints_m: np.ndarray, neighbors: list[list[int]], lengths_m: np.ndarray) -> GraphOperator:
    n = len(neighbors)
    pi, pj = [], []
    for i, nb in enumerate(neighbors):
        for j in nb:
            if i == j:
                raise ValueError("self loops are not allowed")
            if i not in neighbors[j]:
                raise ValueError("adjacency must be symmetric")
            pi.append(i)
            pj.append(j)
    pi_a, pj_a = np.array(pi, dtype=int), np.array(pj, dtype=int)
    vec = midpoints_m[pj_a] - midpoints_m[pi_a] if len(pi) else np.zeros((0, 2))
    dist_m = np.linalg.norm(vec, axis=1) if len(pi) else np.zeros(0)
    dist_m = np.maximum(dist_m, 1.0)
    unit = vec / dist_m[:, None] if len(pi) else vec
    raw = 1.0 / (dist_m / 1000.0)  # closer neighbours exchange more
    rowsum = np.bincount(pi_a, weights=raw, minlength=n) if len(pi) else np.zeros(n)
    scale = rowsum.max() if rowsum.size and rowsum.max() > 0 else 1.0
    w = raw / scale  # symmetric because raw is symmetric and scale is global
    return GraphOperator(pi_a, pj_a, dist_m / 1000.0, unit, w, np.asarray(lengths_m) / 1000.0, n)


def wind_vector(dir_from_deg: float) -> np.ndarray:
    """Unit vector (east, north) the wind blows TOWARDS."""
    rad = np.deg2rad((dir_from_deg + 180.0) % 360.0)
    return np.array([np.sin(rad), np.cos(rad)])


def _rates(op: GraphOperator, wind_ms: np.ndarray, wind_dir_deg: float, coupling: float):
    """Directed advective transfer rate per pair (1/h) and boundary loss per segment (1/h)."""
    if op.pairs_i.size == 0:
        cos_pos = np.zeros(0)
    else:
        cos_pos = np.maximum(0.0, op.unit_ij @ wind_vector(wind_dir_deg))
    speed_kmh = 3.6 * np.asarray(wind_ms)
    if op.pairs_i.size:
        # split each segment's downwind outflow between its downwind neighbours in proportion
        # to alignment, so a junction with many neighbours does not multiply the transport speed
        cos_sum = np.bincount(op.pairs_i, weights=cos_pos, minlength=op.n)
        share = np.divide(cos_pos, cos_sum[op.pairs_i], out=np.zeros_like(cos_pos), where=cos_sum[op.pairs_i] > 0)
        a = coupling * speed_kmh[op.pairs_i] * cos_pos * share / op.dist_km
    else:
        a = np.zeros(0)
    # open boundary: fog leaves the network when no neighbour lies downwind
    max_cos = np.zeros(op.n)
    if op.pairs_i.size:
        np.maximum.at(max_cos, op.pairs_i, cos_pos)
    b = coupling * speed_kmh * (1.0 - max_cos) / np.maximum(op.lengths_km, 0.05)
    return a, b


def step_fog(F: np.ndarray, op: GraphOperator, dt_h: float, S: np.ndarray, wind_ms: np.ndarray,
             wind_dir_deg: float, D: float, a_form: float, lam: float, coupling: float) -> np.ndarray:
    """Advance fog by dt_h hours with stability-controlled sub-steps."""
    adv, bnd = _rates(op, wind_ms, wind_dir_deg, coupling)
    out_adv = np.bincount(op.pairs_i, weights=adv, minlength=op.n) if adv.size else np.zeros(op.n)
    diff_row = np.bincount(op.pairs_i, weights=op.w, minlength=op.n) if op.w.size else np.zeros(op.n)
    max_rate = float(np.max(D * diff_row + out_adv + bnd + lam + a_form * S)) if op.n else 0.0
    n_sub = max(1, int(np.ceil(dt_h * max_rate / 0.9)))
    h = dt_h / n_sub
    F = F.astype(float).copy()
    for _ in range(n_sub):
        dF = np.zeros_like(F)
        if op.pairs_i.size:
            # diffusion: for each directed pair i->j add D w (F_j - F_i) to i
            np.add.at(dF, op.pairs_i, D * op.w * (F[op.pairs_j] - F[op.pairs_i]))
            # advection: flux i -> j
            flux = adv * F[op.pairs_i]
            np.add.at(dF, op.pairs_i, -flux)
            np.add.at(dF, op.pairs_j, flux)
        dF += -bnd * F + a_form * S * (1.0 - F) - lam * F
        F = np.clip(F + h * dF, 0.0, 1.0)
    return F


def initial_fog(midpoints_m: np.ndarray, bbox: tuple[float, float, float, float], peak: float,
                center_frac: tuple[float, float], radius_frac: float) -> np.ndarray:
    x0, y0, x1, y1 = bbox
    cx = x0 + center_frac[0] * (x1 - x0)
    cy = y0 + center_frac[1] * (y1 - y0)
    extent = max(x1 - x0, y1 - y0, 1.0)
    r = radius_frac * extent
    d2 = (midpoints_m[:, 0] - cx) ** 2 + (midpoints_m[:, 1] - cy) ** 2
    return np.clip(peak * np.exp(-d2 / (2 * r * r)), 0.0, 1.0)
