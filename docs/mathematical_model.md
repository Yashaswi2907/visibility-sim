# Mathematical model

Everything here is a **modelled estimate from synthetic, seeded inputs**. It is not a certified
forecasting system, visibility is not measured, and risk scores are not accident probabilities.

Code: `backend/src/simulation`, `backend/src/environment`, `backend/src/risk`.

## Units and conventions

| Quantity | Unit |
|---|---|
| Relative humidity | **percent, 0–100** (used everywhere, API included) |
| Temperature, dew point | °C |
| Wind speed | m/s |
| Wind direction | meteorological degrees, direction the wind blows **from** (270 = westerly, moves fog east) |
| Fog concentration F | dimensionless, [0, 1] |
| Distance | metres (km inside rate expressions) |
| Solver time | hours; configuration uses minutes |

## 1. Road graph G = (V, E)

`road_graph.generate_road_network(target_segments, seed, ...)`

1. ≈0.75 × target junctions are placed on a jittered grid (900 m spacing).
2. Candidate edges come from a Delaunay triangulation; edges longer than 1.9 × the median are dropped
   (as long as the graph stays connected).
3. A minimum spanning tree guarantees connectivity, then the shortest remaining candidates are added
   until the target segment count is reached (default 16, within the requested 12–20).
4. Each edge becomes a curved road: a quadratic Bézier whose control point is offset perpendicular by
   `curvature × 0.45 × chord`. Length is the polyline length. Elevation is sampled from a smooth
   seeded field (`elevation_variation_m`).
5. Road type: longest 25 % highways, next 25 % arterials, rest rural; high segments become mountain
   passes when elevation variation ≥ 300 m.

Simulation state lives on **segments**. Two segments are neighbours when they share a junction.
The frontend renders exactly these polylines.

## 2. Environment

For each variable an AR(1) process around a time-varying baseline:

```
X(t) = μ(t) + φ [X(t−1) − μ(t−1)] + σ √(1−φ²) · L z(t),   z ~ N(0, I)
```

`L` is the Cholesky factor of `exp(−d_ij / 1500 m)` between segment midpoints, so neighbouring
segments receive correlated perturbations.

| Variable | Baseline μ(t) | φ | σ |
|---|---|---|---|
| Temperature | base + diurnal cosine + trend·t + lapse_rate·(z−200 m) | 0.90 | 0.4 °C |
| RH | base + trend·t + 1 %·(valley index) | 0.85 | 1.5 % |
| Wind speed | network AR(1) + correlated local AR(1), × elevation exposure | 0.9 / 0.8 | from `wind_variability` |
| Wind direction | network AR(1) around scenario direction | 0.95 | 4°–29° |

Bounds: T ∈ [−30, 15] °C, RH ∈ [5, 100] %, wind ∈ [0, 25] m/s.

**Dew point (Magnus):** `γ = ln(RH/100) + bT/(c+T)`, `Td = cγ/(b−γ)`, b = 17.62, c = 243.12 °C.

## 3. Fog formation driver

```
S_i(t) = max(0, RH_i − RH₀) / (100 − RH₀) · exp(−|T_i − Td_i| / τ)      ∈ [0, 1]
```

A simplified driver: fog forms when the air is close to saturation and the temperature is close
to the dew point. It is not a microphysical model.

## 4. Fog propagation

```
dF_i/dt = D Σ_j w_ij (F_j − F_i)                    diffusion (symmetric weights)
        + Σ_j A_ji F_j − Σ_j A_ij F_i − B_i F_i      upwind wind advection + open boundary
        + a S_i (1 − F_i)                            saturating formation
        − λ F_i                                      dissipation
```

* `w_ij ∝ 1 / d_ij` (midpoint distance), scaled by one global constant so the maximum row sum is 1;
  the symmetry makes diffusion exactly mass-conserving (tested).
* `A_ij = c_adv · u_i · cos⁺θ_ij · s_ij / d_ij`, where θ_ij is the angle between the wind vector and
  the direction i→j, `cos⁺ = max(0, cos)`, `s_ij = cos⁺_ij / Σ_k cos⁺_ik` splits a segment's
  outflow among its downwind neighbours (so a junction does not multiply the transport speed), and
  `c_adv` (`advection_coupling`) is the fraction of the wind speed at which the fog bank translates.
* `B_i = c_adv · u_i · (1 − max_j cos⁺_ij) / L_i` lets fog leave the network when no neighbour lies
  downwind.
* The saturating formation term `a S (1−F)` is a documented variant of the brief's `a S` that keeps
  F bounded without relying on clipping.

**Numerics.** Explicit Euler with adaptive sub-steps: per output step, `n_sub = ⌈Δt · r_max / 0.9⌉`
where `r_max` is the largest total loss rate of any segment. This guarantees `1 − h·r ≥ 0.1`, so F
stays non-negative; F is additionally clamped to [0, 1]. Diffusion, dissipation and wind direction
are tested separately (`tests/test_simulation.py`).

## 5. Visibility (Koschmieder)

```
β = β_clear + k_f F,    V = 3.912 / β
β_clear = 3.912 / 20 000 m,   k_f = 3.912 / 40 m − β_clear
```

Clear air → 20 km, F = 1 → 40 m. V is clipped to [10 m, 20 km]; non-positive β is rejected.

## 6. Risk score

```
H_vis  = clip((V_safe − V) / (V_safe − V_min), 0, 1)          V_safe = 1000 m, V_min = 50 m
H_road = wetness · (0.5 + 0.5 · clip((2 − T)/4, 0, 1))        icing amplification near/below 0 °C
H_geom = 0.5 · curvature + 0.25 · clip(grade/0.08) + 0.25 · clip((speed − 40)/60)
Risk   = 100 · (0.65 H_vis + 0.20 H_road + 0.15 H_geom)
```

Road wetness(t) = base + 0.35 F + 0.25 · clip((RH − 90)/10). Categories: 0–24 Low, 25–49 Moderate,
50–74 High, 75–100 Critical. Thresholds and V_safe/V_min are admin-configurable and are snapshotted
into every simulation record so results stay reproducible.

## 7. Future hazard analysis

Per segment, relative to t = 0: current risk, maximum future risk, time to peak, time until the High
threshold is first crossed, hours above High, maximum rate of increase (risk/h), linear visibility
trend (m/h), minimum visibility, and `becomes_hazardous_later` (currently below High, later at or
above it).
