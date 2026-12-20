"""Future hazard analysis per road segment over the simulated horizon."""
from __future__ import annotations

import numpy as np


def analyze_future(risk: np.ndarray, vis: np.ndarray, times_h: np.ndarray, segment_ids: list[str],
                   now_index: int = 0, high: float = 50.0) -> list[dict]:
    """risk, vis: (T, n). Returns one record per segment, relative to `now_index`."""
    T, n = risk.shape
    if not 0 <= now_index < T:
        raise ValueError("now_index out of range")
    dt = float(times_h[1] - times_h[0]) if T > 1 else 0.0
    out = []
    for i in range(n):
        r = risk[now_index:, i]
        v = vis[now_index:, i]
        t = times_h[now_index:] - times_h[now_index]
        cur = float(r[0])
        k_peak = int(np.argmax(r))
        above = r >= high
        if cur >= high:
            t_cross = 0.0
        else:
            idx = np.flatnonzero(above)
            t_cross = float(t[idx[0]]) if idx.size else None
        slopes = np.diff(r) / dt if T - now_index > 1 and dt > 0 else np.zeros(1)
        if len(t) > 1:
            vis_trend = float(np.polyfit(t, v, 1)[0])
        else:
            vis_trend = 0.0
        out.append({
            "segment_id": segment_ids[i],
            "current_risk": round(cur, 2),
            "max_future_risk": round(float(r.max()), 2),
            "time_to_peak_h": round(float(t[k_peak]), 3),
            "time_to_high_risk_h": None if t_cross is None else round(t_cross, 3),
            "duration_above_high_h": round(float(above.sum() * dt), 3),
            "max_rate_of_increase_per_h": round(float(max(0.0, slopes.max())), 3),
            "visibility_trend_m_per_h": round(vis_trend, 2),
            "min_visibility_m": round(float(v.min()), 1),
            "becomes_hazardous_later": bool(cur < high <= float(r.max())),
        })
    return out
