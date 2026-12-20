"""Safety-resource allocation: No Intervention, Greedy and MILP (scipy.optimize.milp / HiGHS).

Decision variables x[i, p, a] in {0, 1}: intervention a on segment i during decision
period p (periods aggregate several simulation steps, default 1 h).

Exposure of segment i in period p:     E[i,p] = sum_{t in p} R[i,t] * dt        (risk * h)
Residual exposure (linear):            L_i * E[i,p] * (1 - sum_a eff_a x[i,p,a])
with                                   sum_a eff_a x[i,p,a] <= eff_max (< 1)

Objective (minimise):
    sum L_i E[i,p] (1 - sum_a eff_a x)  +  c_cost * sum cost_a x  +  c_switch * sum (u + v)
u[i,p,a] >= x[i,p,a] - x[i,p-1,a]  (switch on),  v[i,p,a] >= x[i,p-1,a] - x[i,p,a]  (switch off)
are binary auxiliaries that linearise the switching penalty |x_p - x_{p-1}|.

Constraints: total budget, max interventions per period, per-type capacity per period,
availability and road compatibility (fixed to 0 through variable bounds), combined
effectiveness cap per (i, p), and minimum deployment duration x[i,q,a] >= u[i,p,a]
for q in [p, p + m_a - 1].

These are RECOMMENDATIONS inside a simulation. Nothing is physically deployed.
"""
from __future__ import annotations

import time
from dataclasses import dataclass, field

import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp
from scipy.sparse import lil_matrix


@dataclass(frozen=True)
class Intervention:
    key: str
    label: str
    cost: float                 # resource units per period deployed
    effectiveness: float        # fractional modelled risk reduction
    capacity: int               # simultaneous deployments per period
    min_duration_periods: int = 1
    compatible_speeds: tuple[str, ...] = ("high", "medium", "low")
    available_periods: tuple[int, ...] | None = None  # None = always available


DEFAULT_INTERVENTIONS: tuple[Intervention, ...] = (
    Intervention("signage", "Warning / signage", cost=1.0, effectiveness=0.20, capacity=8, min_duration_periods=2),
    Intervention("speed_reduction", "Temporary speed reduction", cost=2.0, effectiveness=0.35, capacity=5,
                 compatible_speeds=("high", "medium")),
    Intervention("patrol", "Patrol / inspection", cost=4.0, effectiveness=0.50, capacity=2),
)


@dataclass
class OptimizationProblem:
    segment_ids: list[str]
    lengths_km: np.ndarray        # (n,)
    speed_category: list[str]
    exposure: np.ndarray          # (n, P) risk * hours
    peak_risk: np.ndarray         # (n, P)
    period_hours: float
    budget: float
    interventions: tuple[Intervention, ...] = DEFAULT_INTERVENTIONS
    max_per_period: int = 10
    eff_max: float = 0.75
    cost_penalty: float = 0.5
    switch_penalty: float = 1.0
    high_threshold: float = 50.0
    allowed: np.ndarray = field(init=False)  # (n, P, A) bool

    def __post_init__(self) -> None:
        if self.budget < 0 or not np.isfinite(self.budget):
            raise ValueError("budget must be a finite, non-negative number")
        if not (0 < self.eff_max < 1):
            raise ValueError("eff_max must be in (0, 1)")
        if self.max_per_period < 0:
            raise ValueError("max_per_period must be >= 0")
        for iv in self.interventions:
            if not (0 < iv.effectiveness < 1) or iv.cost <= 0 or iv.capacity < 0 or iv.min_duration_periods < 1:
                raise ValueError(f"invalid intervention definition: {iv.key}")
        if np.any(self.exposure < 0) or np.any(self.lengths_km <= 0):
            raise ValueError("exposure must be >= 0 and lengths > 0")
        n, P = self.exposure.shape
        A = len(self.interventions)
        allowed = np.ones((n, P, A), dtype=bool)
        for a, iv in enumerate(self.interventions):
            for i in range(n):
                if self.speed_category[i] not in iv.compatible_speeds:
                    allowed[i, :, a] = False
            if iv.available_periods is not None:
                mask = np.zeros(P, dtype=bool)
                mask[[p for p in iv.available_periods if 0 <= p < P]] = True
                allowed[:, ~mask, a] = False
        self.allowed = allowed

    @property
    def shape(self) -> tuple[int, int, int]:
        return self.exposure.shape[0], self.exposure.shape[1], len(self.interventions)

    @property
    def cost(self) -> np.ndarray:
        return np.array([iv.cost for iv in self.interventions])

    @property
    def eff(self) -> np.ndarray:
        return np.array([iv.effectiveness for iv in self.interventions])

    @property
    def benefit(self) -> np.ndarray:
        """(n, P, A) modelled exposure reduction of each single assignment."""
        return self.lengths_km[:, None, None] * self.exposure[:, :, None] * self.eff[None, None, :]


def build_problem(risk: np.ndarray, lengths_m: np.ndarray, speed_category: list[str], segment_ids: list[str],
                  dt_h: float, period_steps: int, budget: float, **kw) -> OptimizationProblem:
    T, n = risk.shape
    if period_steps < 1:
        raise ValueError("period_steps must be >= 1")
    P = int(np.ceil(T / period_steps))
    exp_ = np.zeros((n, P))
    peak = np.zeros((n, P))
    for p in range(P):
        block = risk[p * period_steps:(p + 1) * period_steps]
        exp_[:, p] = block.sum(axis=0) * dt_h
        peak[:, p] = block.max(axis=0)
    return OptimizationProblem(segment_ids, np.asarray(lengths_m) / 1000.0, list(speed_category), exp_, peak,
                               period_steps * dt_h, budget, **kw)


# ----------------------------------------------------------------------------- evaluation

def switches(x: np.ndarray) -> int:
    prev = np.concatenate([np.zeros_like(x[:, :1, :]), x[:, :-1, :]], axis=1)
    return int(np.abs(x - prev).sum())


def check_feasibility(prob: OptimizationProblem, x: np.ndarray) -> list[str]:
    """Returns a list of violated constraints (empty = feasible)."""
    errs: list[str] = []
    n, P, A = prob.shape
    if x.shape != (n, P, A):
        return [f"assignment shape {x.shape} != {(n, P, A)}"]
    if not np.all((x == 0) | (x == 1)):
        errs.append("non-binary assignment")
    if np.any(x[~prob.allowed] > 0):
        errs.append("assignment to unavailable or incompatible intervention")
    if float((x * prob.cost[None, None, :]).sum()) > prob.budget + 1e-6:
        errs.append("budget exceeded")
    if np.any(x.sum(axis=(0, 2)) > prob.max_per_period):
        errs.append("max interventions per period exceeded")
    cap = np.array([iv.capacity for iv in prob.interventions])
    if np.any(x.sum(axis=0) > cap[None, :]):
        errs.append("intervention capacity exceeded")
    if np.any((x * prob.eff[None, None, :]).sum(axis=2) > prob.eff_max + 1e-9):
        errs.append("combined effectiveness cap exceeded (conflicting assignments)")
    for a, iv in enumerate(prob.interventions):
        m = iv.min_duration_periods
        if m <= 1:
            continue
        for i in range(n):
            run = 0
            for p in range(P + 1):
                on = p < P and x[i, p, a] > 0
                if on:
                    run += 1
                else:
                    if 0 < run < m and p < P:  # a run shorter than m that ended before the horizon end
                        errs.append(f"minimum duration violated: {prob.segment_ids[i]}/{iv.key}")
                    run = 0
    return errs


def evaluate(prob: OptimizationProblem, x: np.ndarray) -> dict:
    n, P, A = prob.shape
    base = float((prob.lengths_km[:, None] * prob.exposure).sum())
    reduction = float((prob.benefit * x).sum())
    cost = float((x * prob.cost[None, None, :]).sum())
    sw = switches(x)
    return {
        "baseline_exposure": base,
        "exposure": base - reduction,
        "resource_cost": cost,
        "switches": sw,
        "objective": base - reduction + prob.cost_penalty * cost + prob.switch_penalty * sw,
    }


def _report(prob: OptimizationProblem, x: np.ndarray, method: str, status: str, message: str,
            runtime: float, extra: dict | None = None) -> dict:
    n, P, A = prob.shape
    ev = evaluate(prob, x)
    base = ev["baseline_exposure"]
    assignments = []
    for i in range(n):
        for a, iv in enumerate(prob.interventions):
            periods = [int(p) for p in np.flatnonzero(x[i, :, a] > 0)]
            if not periods:
                continue
            ben = float(prob.benefit[i, periods, a].sum())
            assignments.append({
                "segment_id": prob.segment_ids[i],
                "intervention": iv.key,
                "intervention_label": iv.label,
                "periods": periods,
                "start_h": round(periods[0] * prob.period_hours, 3),
                "end_h": round((periods[-1] + 1) * prob.period_hours, 3),
                "resource_cost": round(iv.cost * len(periods), 3),
                "modelled_benefit": round(ben, 3),
                "benefit_per_cost": round(ben / (iv.cost * len(periods)), 3),
                "peak_risk_in_window": round(float(prob.peak_risk[i, periods].max()), 2),
                "segment_length_km": round(float(prob.lengths_km[i]), 3),
                "reason": (f"Peak modelled risk {prob.peak_risk[i, periods].max():.1f} over "
                           f"{prob.lengths_km[i]:.2f} km; {iv.label.lower()} cuts modelled exposure by "
                           f"{ben:.1f} km·risk·h for {iv.cost * len(periods):.0f} resource units."),
            })
    assignments.sort(key=lambda r: (-r["modelled_benefit"], r["segment_id"], r["intervention"]))
    served = x.sum(axis=(1, 2)) > 0
    high = prob.peak_risk.max(axis=1) >= prob.high_threshold
    schedule = {prob.segment_ids[i]: [[int(p), prob.interventions[a].key] for p in range(P) for a in range(A)
                                      if x[i, p, a] > 0] for i in range(n)}
    res = {
        "method": method,
        "status": status,
        "message": message,
        "computation_time_s": round(runtime, 4),
        "budget": prob.budget,
        "resource_cost": round(ev["resource_cost"], 3),
        "unused_resources": round(prob.budget - ev["resource_cost"], 3),
        "utilization_pct": round(100.0 * ev["resource_cost"] / prob.budget, 2) if prob.budget > 0 else 0.0,
        "baseline_exposure": round(base, 3),
        "exposure": round(ev["exposure"], 3),
        "improvement_pct": round(100.0 * (base - ev["exposure"]) / base, 3) if base > 0 else 0.0,
        "objective": round(ev["objective"], 3),
        "switches": ev["switches"],
        "assignments": assignments,
        "selected_segments": sorted({a["segment_id"] for a in assignments}),
        "unserved_high_risk_segments": [prob.segment_ids[i] for i in range(n) if high[i] and not served[i]],
        "per_period_usage": [int(v) for v in x.sum(axis=(0, 2))],
        "schedule": schedule,
        "period_hours": prob.period_hours,
        "feasibility_violations": check_feasibility(prob, x),
    }
    if extra:
        res.update(extra)
    return res


# ----------------------------------------------------------------------------- strategies

def solve_baseline(prob: OptimizationProblem) -> tuple[np.ndarray, dict]:
    t0 = time.perf_counter()
    x = np.zeros(prob.shape)
    return x, _report(prob, x, "none", "optimal", "No interventions (baseline).", time.perf_counter() - t0)


def solve_greedy(prob: OptimizationProblem) -> tuple[np.ndarray, dict]:
    """Deterministic greedy on deployment blocks ranked by net benefit per resource unit."""
    t0 = time.perf_counter()
    n, P, A = prob.shape
    ben = prob.benefit
    cands = []
    for i in range(n):
        for a, iv in enumerate(prob.interventions):
            m = iv.min_duration_periods
            for p in range(P):
                block = list(range(p, min(p + m, P)))
                if len(block) < m and p + len(block) < P:
                    continue
                if not prob.allowed[i, block, a].all():
                    continue
                gain = float(ben[i, block, a].sum())
                cost = iv.cost * len(block)
                score = (gain - prob.cost_penalty * cost) / cost
                if score > 0:
                    cands.append((-score, i, a, p, block, cost))
    cands.sort(key=lambda c: (c[0], c[1], c[2], c[3]))
    x = np.zeros((n, P, A))
    spent = 0.0
    cap = np.array([iv.capacity for iv in prob.interventions])
    for _, i, a, p, block, cost in cands:
        if spent + cost > prob.budget + 1e-9:
            continue
        if x[i, block, a].any():
            continue
        if np.any(x[:, block, :].sum(axis=(0, 2)) + 1 > prob.max_per_period):
            continue
        if np.any(x[:, block, a].sum(axis=0) + 1 > cap[a]):
            continue
        if np.any((x[i, block, :] * prob.eff).sum(axis=1) + prob.eff[a] > prob.eff_max + 1e-9):
            continue
        x[i, block, a] = 1
        spent += cost
    return x, _report(prob, x, "greedy", "completed", "Greedy heuristic (no optimality guarantee).",
                      time.perf_counter() - t0)


def solve_milp(prob: OptimizationProblem, time_limit_s: float = 20.0) -> tuple[np.ndarray | None, dict]:
    t0 = time.perf_counter()
    n, P, A = prob.shape
    N = n * P * A

    def ix(i: int, p: int, a: int) -> int:
        return (i * P + p) * A + a

    nv = 3 * N  # x, u, v
    c = np.zeros(nv)
    ben = prob.benefit
    for i in range(n):
        for p in range(P):
            for a in range(A):
                c[ix(i, p, a)] = -ben[i, p, a] + prob.cost_penalty * prob.cost[a]
    c[N:] = prob.switch_penalty

    ub = np.ones(nv)
    ub[:N] = prob.allowed.reshape(-1).astype(float)

    rows: list[tuple[dict[int, float], float, float]] = []
    rows.append(({ix(i, p, a): prob.cost[a] for i in range(n) for p in range(P) for a in range(A)}, -np.inf, prob.budget))
    for p in range(P):
        rows.append(({ix(i, p, a): 1.0 for i in range(n) for a in range(A)}, -np.inf, prob.max_per_period))
        for a, iv in enumerate(prob.interventions):
            rows.append(({ix(i, p, a): 1.0 for i in range(n)}, -np.inf, iv.capacity))
    for i in range(n):
        for p in range(P):
            rows.append(({ix(i, p, a): prob.eff[a] for a in range(A)}, -np.inf, prob.eff_max))
    for i in range(n):
        for p in range(P):
            for a, iv in enumerate(prob.interventions):
                k = ix(i, p, a)
                on = {N + k: 1.0, k: -1.0}
                off = {2 * N + k: 1.0, k: 1.0}
                if p > 0:
                    on[ix(i, p - 1, a)] = 1.0
                    off[ix(i, p - 1, a)] = -1.0
                rows.append((on, 0.0, np.inf))    # u >= x_p - x_{p-1}
                rows.append((off, 0.0, np.inf))   # v >= x_{p-1} - x_p
                for q in range(p + 1, min(p + iv.min_duration_periods, P)):
                    rows.append(({ix(i, q, a): 1.0, N + k: -1.0}, 0.0, np.inf))  # x_q >= u_p

    M = lil_matrix((len(rows), nv))
    lb_r, ub_r = np.empty(len(rows)), np.empty(len(rows))
    for r, (coef, lo, hi) in enumerate(rows):
        for j, v in coef.items():
            M[r, j] = v
        lb_r[r], ub_r[r] = lo, hi

    res = milp(c=c, constraints=LinearConstraint(M.tocsr(), lb_r, ub_r), integrality=np.ones(nv),
               bounds=Bounds(np.zeros(nv), ub), options={"time_limit": time_limit_s, "disp": False})
    runtime = time.perf_counter() - t0
    meta = {"solver": "HiGHS (scipy.optimize.milp)", "solver_status_code": int(res.status),
            "solver_message": str(res.message), "n_variables": nv, "n_binary": nv, "n_constraints": len(rows),
            "mip_gap": None if getattr(res, "mip_gap", None) is None else float(res.mip_gap)}
    if res.x is None:
        status = {2: "infeasible", 3: "unbounded"}.get(res.status, "failed")
        return None, {"method": "milp", "status": status, "message": f"MILP did not return a solution: {res.message}",
                      "computation_time_s": round(runtime, 4), "budget": prob.budget, "assignments": [],
                      **meta}
    x = np.rint(res.x[:N]).reshape(n, P, A)
    status = "optimal" if res.status == 0 else "feasible_time_limit"
    msg = "Optimal solution found." if res.status == 0 else f"Time/iteration limit reached; best feasible solution returned ({res.message})."
    report = _report(prob, x, "milp", status, msg, runtime, meta)
    if report["feasibility_violations"]:
        report["status"] = "failed"
        report["message"] = "Solver output failed post-solve validation; not used."
        return None, report
    return x, report


def residual_risk(risk: np.ndarray, x: np.ndarray, prob: OptimizationProblem, period_steps: int) -> np.ndarray:
    """(T, n) modelled residual risk after applying the assignment."""
    T, n = risk.shape
    red = (x * prob.eff[None, None, :]).sum(axis=2)  # (n, P)
    per_step = np.repeat(red, period_steps, axis=1)[:, :T].T
    return risk * (1.0 - per_step)
