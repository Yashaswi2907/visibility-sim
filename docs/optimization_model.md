# Optimisation model

Code: `backend/src/optimizer/model.py`. All interventions are **recommendations inside the
simulation**; the software deploys nothing physically.

## Decision periods

Simulation steps (default 10 min) are grouped into decision periods (default 60 min). Exposure of
segment i in period p is `E[i,p] = Σ_{t∈p} R[i,t]·Δt` (risk·hours). This keeps an 8-hour, 16-segment
problem at 384 assignment binaries.

## Interventions

| key | cost / period | modelled effectiveness | capacity / period | min duration | compatible roads |
|---|---|---|---|---|---|
| signage | 1 | 0.20 | 8 | 2 periods | all |
| speed_reduction | 2 | 0.35 | 5 | 1 | high & medium speed |
| patrol | 4 | 0.50 | 2 | 1 | all |

`available_periods` can restrict an intervention to specific periods.

## Variables

* `x[i,p,a] ∈ {0,1}` — intervention a on segment i in period p.
* `u[i,p,a], v[i,p,a] ∈ {0,1}` — switch-on / switch-off auxiliaries.

## Objective (linear)

```
min  Σ L_i E[i,p] (1 − Σ_a eff_a x[i,p,a])       residual exposure (km·risk·h)
   + c_cost   Σ cost_a x[i,p,a]                   (c_cost = 0.5)
   + c_switch Σ (u + v)                            (c_switch = 1.0)
```

The constant `Σ L E` is dropped inside the solver and added back when reporting.

## Constraints

| constraint | form |
|---|---|
| budget | Σ cost_a x ≤ B |
| interventions per period | Σ_{i,a} x[i,p,a] ≤ 10 |
| capacity | Σ_i x[i,p,a] ≤ cap_a |
| availability / compatibility | upper bound of x fixed to 0 |
| no conflicting assignments | Σ_a eff_a x[i,p,a] ≤ 0.75 (keeps residual risk ≥ 25 % and rules out speed+patrol) |
| switching linearisation | u ≥ x_p − x_{p−1}, v ≥ x_{p−1} − x_p (x_{−1} = 0) |
| minimum duration | x[i,q,a] ≥ u[i,p,a] for q ∈ [p, p+m_a−1] within the horizon |

Solved with `scipy.optimize.milp` (HiGHS), 20 s time limit. Statuses are reported verbatim:
`optimal`, `feasible_time_limit` (best incumbent at the limit), `infeasible`, `unbounded`, `failed`.
Every returned solution is re-checked by `check_feasibility`; one that fails is discarded and reported
as `failed`, never shown as a result. A Greedy fallback is only produced when the caller asks for it
and is labelled `greedy_fallback`.

## Greedy

Candidates are deployment *blocks* (a start period plus the intervention's minimum duration). Score
= (benefit − c_cost·cost) / cost; candidates are sorted by score then (segment, intervention,
period) for determinism, and accepted if every constraint above still holds. Greedy ignores the
switching penalty when ranking, which is why its **residual exposure** can occasionally be slightly
lower than the MILP's while its **total objective** is higher: the MILP trades a little exposure for
fewer on/off switches. The MILP objective is never worse than Greedy's (tested).

## Reported per run

selected assignments (with a plain-language reason: peak risk, length, benefit, cost), selected
segments, resource cost, unused resources, utilisation, baseline exposure, exposure, improvement %,
objective, switches, unserved high-risk segments, per-period usage, schedule, solver status, solver
message, variable/constraint counts, computation time, and the residual-risk time series.
