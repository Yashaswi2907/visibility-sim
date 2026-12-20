import type { OptReport, SimulationRecord, SimulationResult, User } from "../types/api";

export const user: User = { id: "usr_1", email: "u@example.org", name: "Uma User", role: "USER", is_active: true, created_at: "2026-12-18T10:00:00+00:00", last_login_at: null };
export const admin: User = { ...user, id: "usr_a", email: "a@example.org", name: "Ada Admin", role: "ADMIN" };

export function sim(id: string, extra: Partial<SimulationRecord> = {}): SimulationRecord {
  return {
    id, user_id: "usr_1", scenario_id: "moving-fog-front", scenario_name: "Moving Fog Front", status: "COMPLETED",
    config: { simulation: { seed: 42 } as SimulationRecord["config"]["simulation"], system: {} }, created_at: "2026-12-18T10:00:00+00:00",
    started_at: null, completed_at: "2026-12-18T10:00:02+00:00", duration_h: 8, resource_budget: 40, optimization_method: "milp",
    baseline_exposure: 100, optimized_exposure: 90, summary: null, error: null, execution_env: "local", ...extra,
  };
}

export function result(): SimulationResult {
  const T = 3, segs = ["S01", "S02"];
  const grid = (v: number) => Array.from({ length: T }, () => segs.map(() => v));
  return {
    engine_version: "1", config: { scenario_id: "m", scenario_name: "Moving Fog Front", params: {} as never, duration_h: 0.33, time_step_min: 10, seed: 42, resource_budget: 10, optimizer: "both", decision_period_min: 10 },
    network: { nodes: [], bbox: [0, 0, 1000, 1000], segments: segs.map((s, i) => ({ segment_id: s, from_node: i, to_node: i + 1, length_m: 900, elevation_m: 200, curvature: 0.1, grade: 0.01, road_type: "rural", speed_category: "low", speed_kmh: 50, wetness: 0.3, midpoint: [0, 0], polyline: [[0, 0, 0], [900, 0, 0]], adjacent_segments: [] })) },
    times_h: [0, 1 / 6, 2 / 6],
    series: { temperature_c: grid(1), relative_humidity_pct: grid(95), dew_point_c: grid(0.5), wind_speed_ms: grid(2), wind_dir_deg: [270, 270, 270], fog: grid(0.5), formation_signal: grid(0.2), visibility_m: grid(80), road_wetness: grid(0.4), risk: [[60, 20], [70, 30], [80, 55]], h_visibility: grid(0.9), h_road: grid(0.3) },
    h_geometry: [0.1, 0.1],
    hazard: [
      { segment_id: "S01", current_risk: 60, max_future_risk: 80, time_to_peak_h: 0.33, time_to_high_risk_h: 0, duration_above_high_h: 0.5, max_rate_of_increase_per_h: 60, visibility_trend_m_per_h: 0, min_visibility_m: 80, becomes_hazardous_later: false },
      { segment_id: "S02", current_risk: 20, max_future_risk: 55, time_to_peak_h: 0.33, time_to_high_risk_h: 0.33, duration_above_high_h: 0.17, max_rate_of_increase_per_h: 150, visibility_trend_m_per_h: 0, min_visibility_m: 80, becomes_hazardous_later: true },
    ],
    summary: { segments: 2, steps: 3, mean_visibility_m: 80, min_visibility_m: 80, max_risk: 80, mean_risk: 50, current_category_counts: { Low: 1, Moderate: 0, High: 1, Critical: 0 }, peak_category_counts: { Low: 0, Moderate: 0, High: 1, Critical: 1 }, segments_becoming_hazardous: ["S02"], runtime_s: 0.01 },
    thresholds: { v_safe_m: 1000, v_min_m: 50, moderate: 25, high: 50, critical: 75 },
  };
}

export function report(method: string, exposure: number, extra: Partial<OptReport> = {}): OptReport {
  return {
    method, status: method === "greedy" ? "completed" : "optimal", message: "ok", computation_time_s: 0.01, budget: 10, resource_cost: method === "none" ? 0 : 6,
    unused_resources: 4, utilization_pct: 60, baseline_exposure: 100, exposure, improvement_pct: 100 - exposure, objective: exposure, switches: 2,
    assignments: method === "none" ? [] : [{ segment_id: "S01", intervention: "patrol", intervention_label: "Patrol / inspection", periods: [0, 1], start_h: 0, end_h: 0.33, resource_cost: 6, modelled_benefit: 12.3, benefit_per_cost: 2.05, peak_risk_in_window: 70, segment_length_km: 0.9, reason: "Peak modelled risk 70.0 over 0.90 km" }],
    unserved_high_risk_segments: method === "none" ? ["S01", "S02"] : ["S02"], schedule: {}, period_hours: 1 / 6, residual_risk: null, ...extra,
  };
}
