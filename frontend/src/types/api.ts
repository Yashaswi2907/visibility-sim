// Shared data contracts. Mirrors backend/src/schemas and docs/openapi.json.
// Conventions: RH in percent (0-100), temperature degC, wind m/s, wind direction = "from" degrees,
// fog concentration 0-1, distances metres, times hours.

export type Role = "USER" | "ADMIN";
export type RiskCategory = "Low" | "Moderate" | "High" | "Critical";
export type SimStatus = "QUEUED" | "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED";
export type OptimizerChoice = "none" | "greedy" | "milp" | "both";
export type OptMethod = "none" | "greedy" | "milp";

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  is_active: boolean;
  created_at: string;
  last_login_at: string | null;
  auth_methods?: ("password" | "google")[];
  google_email?: string | null;
}

export interface ScenarioParams {
  base_temp_c: number;
  temp_diurnal_amp_c: number;
  temp_trend_c_per_h: number;
  lapse_rate_c_per_km: number;
  base_rh_pct: number;
  rh_trend_pct_per_h: number;
  wind_speed_ms: number;
  wind_dir_deg: number;
  wind_variability: number;
  initial_fog: number;
  initial_fog_center: [number, number];
  initial_fog_radius: number;
  formation_strength: number;
  dissipation_rate: number;
  diffusion_coeff: number;
  advection_coupling: number;
  rh_threshold_pct: number;
  tau_c: number;
  network_size: number;
  elevation_variation_m: number;
  curvature_bias: number;
  road_wetness_base: number;
}

export interface Scenario {
  id: string;
  owner_id: string | null;
  name: string;
  description: string;
  params: ScenarioParams;
  duration_h: number;
  time_step_min: number;
  is_builtin: boolean;
  published: boolean;
  created_at: string;
  updated_at: string;
  kind: "system" | "private";
}

export interface Segment {
  segment_id: string;
  // real-world mode only (OpenStreetMap + provider data)
  osm_id?: number;
  osm_url?: string;
  road_name?: string | null;
  road_ref?: string | null;
  road_class?: string | null;
  speed_source?: string;
  maxspeed_raw?: string | null;
  surface?: string | null;
  bridge?: boolean | null;
  tunnel?: boolean | null;
  oneway?: boolean | null;
  lanes?: number | null;
  latlon?: [number, number][];
  midpoint_latlon?: [number, number];
  elevation_source?: string;
  weather_grid_index?: number;
  weather_grid_distance_m?: number;
  from_node: number;
  to_node: number;
  length_m: number;
  elevation_m: number | null;
  curvature: number;
  grade: number | null;
  road_type: string;
  speed_category: "high" | "medium" | "low";
  speed_kmh: number;
  wetness: number;
  midpoint: [number, number];
  polyline: [number, number, number][];
  adjacent_segments: string[];
}

export interface NetworkNode { id: number; x: number; y: number; z: number }

export interface HazardRecord {
  segment_id: string;
  current_risk: number;
  max_future_risk: number;
  time_to_peak_h: number;
  time_to_high_risk_h: number | null;
  duration_above_high_h: number;
  max_rate_of_increase_per_h: number;
  visibility_trend_m_per_h: number;
  min_visibility_m: number;
  becomes_hazardous_later: boolean;
}

export interface SimSummary {
  segments: number;
  steps: number;
  mean_visibility_m: number;
  min_visibility_m: number;
  max_risk: number;
  mean_risk: number;
  current_category_counts: Record<RiskCategory, number>;
  peak_category_counts: Record<RiskCategory, number>;
  segments_becoming_hazardous: string[];
  runtime_s: number;
  optimization?: Record<string, { status: string; exposure: number | null; improvement_pct: number | null; resource_cost: number | null; computation_time_s: number | null }>;
  total_runtime_s?: number;
}

export interface Thresholds { v_safe_m: number; v_min_m: number; moderate: number; high: number; critical: number }

export interface SimConfig {
  scenario_id: string | null;
  scenario_name: string;
  params: ScenarioParams;
  duration_h: number;
  time_step_min: number;
  seed: number;
  resource_budget: number;
  optimizer: OptimizerChoice;
  decision_period_min: number;
}

export interface SimulationResult {
  engine_version: string;
  config: SimConfig;
  network: { nodes: NetworkNode[]; segments: Segment[]; bbox: [number, number, number, number] };
  times_h: number[];
  series: {
    temperature_c: number[][];
    relative_humidity_pct: number[][];
    dew_point_c: number[][];
    wind_speed_ms: number[][];
    wind_dir_deg: number[];
    fog: number[][];
    formation_signal: number[][];
    visibility_m: number[][];
    road_wetness: number[][];
    risk: number[][];
    h_visibility: number[][];
    h_road: number[][];
  };
  h_geometry: number[];
  hazard: HazardRecord[];
  summary: SimSummary;
  thresholds: Thresholds;
  mode?: "real" | "synthetic";
  geo?: RealGeo;
  weather?: RealWeather;
  series_provenance?: Record<string, string>;
  assumptions?: string[];
}

export interface WeatherProvenance {
  source: string;
  endpoint: string;
  provider_api: string;
  data_type: string;
  mode: string;
  retrieved_at: string;
  timezone: string;
  utc_offset_s: number;
  first_time_local: string | null;
  last_time_local: string | null;
  grid_points: { lat: number; lon: number; elevation_m: number | null }[];
  units: Record<string, string>;
  available_variables: string[];
  missing_variables: string[];
  licence: string;
  cache: { hit: boolean; cached_at: string; age_s: number; stale?: boolean } | null;
}

export interface WeatherDatasetResponse {
  provenance: WeatherProvenance;
  times_local: string[];
  hourly: Record<string, (number | null)[][]>;
  current: (Record<string, number | string> & { grid_index: number })[] | null;
  current_units: Record<string, string> | null;
  warnings?: string[];
}

export interface RealWeather extends WeatherDatasetResponse {
  assignment_method: string;
  start_time_local: string;
  times_local_sim: string[];
}

export interface RegionDef {
  kind: "circle" | "rectangle" | "polygon";
  center?: [number, number];
  radius_m?: number;
  bbox?: [number, number, number, number];
  polygon?: [number, number][];
  label?: string | null;
}

export interface RegionSummary {
  region_id: string;
  kind: string;
  label: string | null;
  area_km2: number;
  centroid: [number, number];
  bounds: [number, number, number, number];
  extent_m: number;
  ring: [number, number][];
  max_area_km2: number;
  definition: RegionDef;
  warnings?: string[];
}

export interface RoadStats {
  ways: number; segments: number; nodes: number; intersections: number; total_length_km: number;
  connected_components: number; largest_component_nodes: number; dropped_short_pieces: number; classes: string[];
  named_segments: number; with_maxspeed: number; with_surface: number; node_matching: string;
}

export interface GeoSegment {
  segment_id: string; osm_id: number; start_node: string; end_node: string; length_m: number;
  coords: [number, number][]; midpoint: [number, number]; road_name: string | null; road_ref: string | null;
  road_class: string | null; maxspeed_kmh: number | null; maxspeed_raw: string | null; surface: string | null;
  bridge: boolean | null; tunnel: boolean | null; oneway: boolean | null; lanes: number | null;
}

export interface RoadNetworkResponse {
  region: RegionSummary;
  classes: string[];
  network: { source: string; stats: RoadStats; nodes: { id: string; lat: number; lon: number; degree: number }[]; segments: GeoSegment[] };
  warnings: string[];
  retrieval: { source: string; endpoint: string | null; osm_base: string | null; cache: { hit: boolean; cached_at: string; age_s: number; stale?: boolean } | null; licence: string };
}

export interface GeoSearchResult {
  name: string; display_name: string; lat: number; lon: number; type: string | null; category: string | null;
  country: string | null; country_code: string | null; region: string | null; district: string | null;
  bbox: number[] | null; osm: string | null; source: string; elevation_m?: number | null;
}

export interface RealGeo {
  origin: { lat: number; lon: number; projection: string };
  location: { name: string | null; display_name: string | null; lat: number | null; lon: number | null; country: string | null; region: string | null; source: string | null };
  region: RegionSummary;
  road_data: { source: string; endpoint: string | null; osm_base: string | null; cache: unknown; stats: RoadStats; licence: string };
  elevation: { source: string; available: boolean; error: string | null };
  nodes: { id: string; lat: number; lon: number }[];
}

export interface Assignment {
  segment_id: string;
  intervention: string;
  intervention_label: string;
  periods: number[];
  start_h: number;
  end_h: number;
  resource_cost: number;
  modelled_benefit: number;
  benefit_per_cost: number;
  peak_risk_in_window: number;
  segment_length_km: number;
  reason: string;
}

export interface InterventionDef {
  key: string;
  label: string;
  cost: number;
  effectiveness: number;
  capacity: number;
  min_duration_periods: number;
  compatible_speeds: string[];
}

export interface OptReport {
  method: string;
  status: string;
  message: string;
  computation_time_s: number;
  budget: number;
  resource_cost?: number;
  unused_resources?: number;
  utilization_pct?: number;
  baseline_exposure?: number;
  exposure?: number;
  improvement_pct?: number;
  objective?: number;
  switches?: number;
  assignments: Assignment[];
  selected_segments?: string[];
  unserved_high_risk_segments?: string[];
  per_period_usage?: number[];
  schedule?: Record<string, [number, string][]>;
  period_hours?: number;
  feasibility_violations?: string[];
  residual_risk?: number[][] | null;
  interventions?: InterventionDef[];
  solver?: string;
  solver_message?: string;
  n_variables?: number;
  n_constraints?: number;
  updated_at?: string;
}

export interface OptimizationStore { runs: Partial<Record<string, OptReport>> }

export interface SimulationRecord {
  id: string;
  user_id: string;
  scenario_id: string | null;
  scenario_name: string;
  status: SimStatus;
  config: { mode?: "real" | "route"; simulation: SimConfig & Partial<RealSimConfig>; system: Record<string, number>; origin?: string;
    request?: { origin: PlaceRef; destination: PlaceRef; departure: string } };
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  duration_h: number;
  resource_budget: number;
  optimization_method: string | null;
  baseline_exposure: number | null;
  optimized_exposure: number | null;
  summary: SimSummary | null;
  error: string | null;
  execution_env: string | null;
  user_email?: string;
}

export interface Page<T> { items: T[]; total: number; page: number; page_size: number }

export interface ResultsResponse { simulation: SimulationRecord; result: SimulationResult; optimization: OptimizationStore }

export interface UserDashboard {
  total_simulations: number;
  completed_simulations: number;
  failed_simulations: number;
  running_simulations: number;
  most_recent: SimulationRecord | null;
  highest_risk: { simulation_id: string; scenario: string; max_risk: number } | null;
  average_modelled_visibility_m: number | null;
  latest_optimization: { method: string; status: string; exposure: number; improvement_pct: number; simulation_id: string; created_at: string; budget: number; resource_cost: number } | null;
  recent_activity: { id: string; scenario_name: string; status: SimStatus; created_at: string; completed_at: string | null }[];
}

export interface AuditLog { id: string; ts: string; actor: string | null; action: string; target: string | null; result: string; details: Record<string, unknown> }

export interface HealthCheck { service: string; kind: string; status: "ok" | "error" | "not_configured"; latency_ms: number | null; detail: string }
export interface SystemHealth { mode: string; overall: string; job_dispatcher: string; checks: HealthCheck[] }

export interface SystemConfig {
  default_duration_h: number;
  default_time_step_min: number;
  default_resource_budget: number;
  default_scenario_id: string;
  risk_moderate: number;
  risk_high: number;
  risk_critical: number;
  v_safe_m: number;
  v_min_m: number;
  max_network_size: number;
  max_duration_h: number;
  max_concurrent_jobs_per_user: number;
  supported_optimizers: OptimizerChoice[];
  risk_w_visibility: number; risk_w_road: number; risk_w_geometry: number;
  fog_rh_threshold_pct: number; fog_tau_c: number; fog_formation_strength: number; fog_dissipation_rate: number;
  fog_diffusion_coeff: number; fog_advection_coupling: number; fog_washout_per_mm: number; fog_elevation_adjustment: boolean;
  check_road_classes: string[]; check_time_step_min: number; check_resource_budget: number; check_optimizer: OptimizerChoice;
  check_radius_nearby_m: number; check_radius_small_m: number; check_radius_large_m: number;
  route_w_high_pct: number; route_w_critical_pct: number; route_w_peak: number; route_tie_margin: number;
  route_segment_target_km: number; route_weather_spacing_km: number; route_spinup_h: number;
}

export interface PreviewResponse { result: SimulationResult; generated_by: string }

export interface RealSimConfig {
  mode: "real";
  location: { name: string | null; display_name: string | null; lat: number | null; lon: number | null; country: string | null; region: string | null };
  region: RegionDef;
  road_classes: string[];
  weather_mode: "forecast" | "historical";
  start_date: string | null;
  start_hour: number;
  model: Record<string, number | boolean>;
}

// ------------------------------------------------------------------ simple user flow
export type Level = "low" | "moderate" | "high" | "critical";
export interface PlainRoad {
  segment_id: string; name: string | null; road_kind: string | null;
  now_level: Level; now_risk: number; peak_level: Level; peak_risk: number; peak_time: string | null;
  now_visibility_m: number; min_visibility_m: number; min_visibility_time: string | null;
  trend: "rising" | "falling" | "steady"; midpoint_latlon?: [number, number] | null;
}
export interface PlainSummary {
  simulation: SimulationRecord;
  mode: "real" | "synthetic";
  place: string | null; place_detail: string | null;
  period: { from: string | null; to: string | null; hours: number };
  overall: { level: Level; title: string; text: string };
  now: { level: Level };
  roads_analyzed: number;
  counts_now: Record<Level, number>; counts_peak: Record<Level, number>;
  lowest_visibility: { m: number; text: string; time: string | null; road: string | null } | null;
  risk_window: { from: string | null; to: string | null; from_h: number; to_h: number; until_end: boolean } | null;
  reasons: string[]; advice: string[]; actions: { key: string; icon: string; title: string; text: string; why: string }[];
  measures: { segment_id: string; road: string | null; measure: string; from: string | null; to: string | null }[];
  weather_now: { time: string | null; kind: "forecast" | "historical"; source: string; values: Partial<Record<"temperature_c" | "humidity_pct" | "wind_ms" | "rain_mm" | "snowfall_cm" | "weather_code" | "provider_visibility_m", number>> } | null;
  timeline: { time: string | null; hours_from_start: number; roads_high_or_worse: number; roads_moderate: number; max_risk: number; mean_risk: number; min_visibility_m: number; temperature_c: number | null; humidity_pct: number | null }[];
  roads: PlainRoad[];
  disclaimer: string;
}
export interface PlaceRef { name: string; display_name?: string | null; lat: number; lon: number; country?: string | null; region?: string | null; source?: string | null }
export type WhenChoice = "now" | "next_hours" | "tomorrow" | "custom";
export interface Trip {
  id: string; name: string; origin: PlaceRef; destination: PlaceRef; straight_line_km: number; created_at: string;
  analyses: { simulation_id: string; created_at: string; status: string; error?: string | null; recommended: string | null; recommended_level: Level | null; departure_local: string | null }[];
}
export interface PlatformService { id: string; name: string; kind: "runtime" | "tooling"; status: "IMPLEMENTED" | "CONFIGURED" | "NOT VERIFIED" | "PLANNED"; verified: boolean; detail: string }
export interface PlatformStatus { mode: "LOCAL" | "AWS"; checked_at: string; services: PlatformService[] }

// ------------------------------------------------------------------ route finder
export interface RouteSegment {
  id: string; name: string | null; ref: string | null; label: string | null; coords: [number, number][];
  length_m: number; start_km: number; eta_local: string; eta_h: number; risk: number; level: Level;
  visibility_m: number; fog: number; factor: "visibility" | "road" | "geometry"; factor_text: string;
  trend: "rising" | "falling" | "steady"; temperature_c: number; humidity_pct: number; wind_ms: number;
  precip_mm_h: number | null; snowfall_cm_h: number | null; road_wetness: number; weather_point_km: number;
  elevation_m: number | null; speed_kmh: number | null;
}
export interface RouteAdvice { key: string; icon: string; title: string; text: string; why: string }
export interface RouteWindow { from_km: number; to_km: number; from_local: string; to_local: string; names: string[]; worst: Level; min_visibility_m: number }
export interface RouteMetrics {
  mean_risk: number; max_risk: number; pct_high_or_worse: number; pct_critical: number; high_km: number; critical_km: number;
  min_visibility_m: number; mean_visibility_m: number; segments: number; segment_counts: Record<Level, number>;
  km_by_level: Record<Level, number>; min_temperature_c: number; max_humidity_pct: number; max_wind_ms: number;
  any_precip: boolean; any_snowfall: boolean; max_weather_point_km: number;
}
export interface RouteOption {
  index: number; name: string; provider_summary: string | null; distance_m: number; duration_s: number; coords: [number, number][];
  evaluated: boolean; unevaluated_reason?: string; rank?: number; score?: number; overall_level?: Level;
  metrics?: RouteMetrics; segments?: RouteSegment[]; windows?: RouteWindow[]; advice?: RouteAdvice[];
  worst_segment?: { id: string; label: string | null; risk: number; level: Level; eta_local: string; factor_text: string };
  summary_names?: string[];
}
export interface RouteAnalysis {
  simulation: SimulationRecord; kind: "route_analysis";
  origin: PlaceRef; destination: PlaceRef; departure_local: string; departure_choice: string;
  weather_mode: "forecast" | "historical"; timezone: string | null;
  routing: { provider: string; provider_name: string; licence: string | null; alternatives_returned: number };
  weather: { source: string; data_type: string; mode: string; retrieved_at: string; timezone: string; licence: string; missing_variables: string[] };
  weather_points: number; routes: RouteOption[]; ranking: number[]; recommended: number;
  explanation: string; notes: string[]; single_route_note: string | null;
  aggregation: { formula: string; a_high: number; a_crit: number; a_peak: number; tie_margin: number; risk_at: string };
  thresholds: { moderate: number; high: number; critical: number }; assumptions: string[]; runtime_s: number;
}
export interface RouteProgress {
  status: SimStatus; error: string | null; stages: string[]; stage: number | null; updated_at: string | null;
  detail: { routes_found?: number; segments?: number; weather_points?: number; segments_evaluated?: number; routes_evaluated?: number;
    route_km?: number[]; message?: string; recommended?: string; elevation?: string; weather_source?: string; done?: boolean };
}

export interface SavedPlace { id: string; label: string; name: string; lat: number; lon: number; created_at: string; updated_at: string }
