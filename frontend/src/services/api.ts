import type { SavedPlace, RouteAnalysis, RouteProgress, PlaceRef, WhenChoice, PlainSummary, Trip, PlatformStatus,
  GeoSearchResult, RegionDef, RegionSummary, RoadNetworkResponse, WeatherDatasetResponse,
  AuditLog, OptReport, Page, PreviewResponse, ResultsResponse, Scenario, ScenarioParams, SimulationRecord,
  SystemConfig, SystemHealth, User, UserDashboard, OptimizerChoice, OptMethod,
} from "../types/api";

export class ApiError extends Error {
  status: number;
  details?: unknown;
  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

let csrfToken: string | null = null;
export function setCsrf(token: string | null) { csrfToken = token; }
export function getCsrf() { return csrfToken; }

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const m = document.cookie.match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
  return m ? decodeURIComponent(m[1]) : null;
}

const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? "";

function messageFrom(body: unknown, status: number): string {
  if (body && typeof body === "object" && "error" in body) {
    const e = (body as { error: { message: unknown; details?: { loc: unknown[]; msg: string }[] } }).error;
    if (e.details?.length) return e.details.map((d) => `${d.loc.slice(1).join(".") || "request"}: ${d.msg}`).join("; ");
    if (typeof e.message === "string") return e.message;
    if (e.message && typeof e.message === "object" && "message" in e.message) return String((e.message as { message: unknown }).message);
    if (Array.isArray(e.message)) return e.message.map((m: { msg?: string }) => m.msg ?? String(m)).join("; ");
  }
  return `Request failed (${status})`;
}

export async function request<T>(method: string, path: string, body?: unknown, opts: { raw?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (method !== "GET") {
    const t = csrfToken ?? readCookie("visim_csrf");
    if (t) headers["x-visim-csrf"] = t;
  }
  let res: Response;
  try {
    res = await fetch(BASE + path, { method, headers, credentials: "include", body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "Cannot reach the VisibilitySim API. Is the backend running?");
  }
  if (opts.raw) {
    if (!res.ok) {
      const j = await res.json().catch(() => null);
      throw new ApiError(res.status, messageFrom(j, res.status));
    }
    return res as unknown as T;
  }
  if (res.status === 204) return undefined as T;
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, messageFrom(json, res.status), json);
  if (json && typeof json === "object" && "csrf_token" in json && typeof json.csrf_token === "string") setCsrf(json.csrf_token);
  return json as T;
}

const qs = (o: Record<string, unknown>) => {
  const p = new URLSearchParams();
  Object.entries(o).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== "") p.set(k, String(v)); });
  const s = p.toString();
  return s ? `?${s}` : "";
};

export const api = {
  // auth
  forgotPassword: (email: string) => request<{ email_delivery: boolean; message: string }>("POST", "/api/auth/forgot-password", { email }),
  register: (b: { email: string; name: string; password: string; accepted_terms?: boolean }) => request<{ user: User; csrf_token: string }>("POST", "/api/auth/register", b),
  userLogin: (b: { email: string; password: string }) => request<{ user: User; redirect: string }>("POST", "/api/auth/user/login", b),
  adminLogin: (b: { email: string; password: string }) => request<{ user: User; redirect: string }>("POST", "/api/auth/admin/login", b),
  authProviders: () => request<{ google: { enabled: boolean; client_id: string | null } }>("GET", "/api/auth/providers"),
  googleLogin: (b: { credential: string; portal: "user" | "admin" }) => request<{ user: User; redirect: string; csrf_token: string }>("POST", "/api/auth/google", b),
  googleLink: (b: { link_token: string; password: string }) => request<{ user: User; redirect: string; csrf_token: string }>("POST", "/api/auth/google/link", b),
  googleConnect: (b: { credential: string }) => request<{ user: User }>("POST", "/api/auth/google/connect", b),
  googleDisconnect: () => request<{ user: User }>("POST", "/api/auth/google/disconnect"),
  logout: () => request<{ ok: boolean }>("POST", "/api/auth/logout"),
  me: () => request<{ user: User; mode: string; csrf_token: string | null }>("GET", "/api/auth/me"),
  changePassword: (b: { current_password: string; new_password: string }) => request<{ ok: boolean }>("POST", "/api/auth/change-password", b),
  health: () => request<{ status: string; mode: string }>("GET", "/api/health"),
  preview: () => request<PreviewResponse>("GET", "/api/public/preview"),

  // user
  dashboard: () => request<UserDashboard>("GET", "/api/user/dashboard"),
  profile: () => request<User>("GET", "/api/user/profile"),
  updateProfile: (name: string) => request<User>("PATCH", "/api/user/profile", { name }),

  // scenarios
  scenarios: () => request<{ items: Scenario[] }>("GET", "/api/scenarios"),
  createScenario: (b: { name: string; description: string; params: ScenarioParams; duration_h: number; time_step_min: number }) =>
    request<Scenario>("POST", "/api/user/scenarios", b),
  updateScenario: (id: string, b: Partial<{ name: string; description: string; params: ScenarioParams; duration_h: number; time_step_min: number }>) =>
    request<Scenario>("PATCH", `/api/user/scenarios/${id}`, b),
  deleteScenario: (id: string) => request<void>("DELETE", `/api/user/scenarios/${id}`),

  // simulations
  submit: (b: { scenario_id?: string | null; params?: ScenarioParams; duration_h?: number; time_step_min?: number; seed: number; resource_budget?: number; optimizer: OptimizerChoice }) =>
    request<SimulationRecord>("POST", "/api/simulations", b),
  simulation: (id: string) => request<SimulationRecord>("GET", `/api/simulations/${id}`),
  results: (id: string) => request<ResultsResponse>("GET", `/api/simulations/${id}/results`),
  optimize: (id: string, b: { method: OptMethod; resource_budget: number; greedy_fallback?: boolean }) =>
    request<{ report: OptReport; fallback: OptReport | null; runs: Record<string, OptReport> }>("POST", `/api/simulations/${id}/optimize`, b),
  history: (p: { status?: string; page?: number; page_size?: number; sort?: string } = {}) =>
    request<Page<SimulationRecord>>("GET", `/api/simulations/history${qs(p)}`),
  deleteSimulation: (id: string, confirm = false) => request<void>("DELETE", `/api/simulations/${id}${confirm ? "?confirm=true" : ""}`),
  exportUrl: (id: string, format: string) => `${BASE}/api/simulations/${id}/export?format=${format}`,

  // real-world data
  geo: {
    search: (q: string) => request<{ source: string; results: GeoSearchResult[]; fallback_reason?: string; attribution: string; policy: string; _cache: { hit: boolean; cached_at: string } }>("GET", `/api/geo/search${qs({ q })}`),
    reverse: (lat: number, lon: number) => request<{ source: string; result: GeoSearchResult }>("GET", `/api/geo/reverse${qs({ lat, lon })}`),
    region: (r: RegionDef) => request<RegionSummary>("POST", "/api/geo/region", r),
    roads: (region_id: string, classes: string[], refresh = false) =>
      request<RoadNetworkResponse>("GET", `/api/geo/road-network${qs({ region_id, classes: classes.join(","), refresh: refresh || undefined })}`),
  },
  weather: {
    current: (lat: number, lon: number) => request<WeatherDatasetResponse>("GET", `/api/weather/current${qs({ lat, lon })}`),
    forecast: (lat: number, lon: number, hours: number) => request<WeatherDatasetResponse>("GET", `/api/weather/forecast${qs({ lat, lon, hours })}`),
    historical: (lat: number, lon: number, start_date: string, end_date: string) =>
      request<WeatherDatasetResponse>("GET", `/api/weather/historical${qs({ lat, lon, start_date, end_date })}`),
  },
  realWorld: {
    submit: (b: Record<string, unknown>) => request<SimulationRecord>("POST", "/api/real-world/simulations", b),
    weatherPreview: (b: Record<string, unknown>) => request<WeatherDatasetResponse>("POST", "/api/real-world/weather-preview", b),
  },
  checks: {
    start: (b: { place: PlaceRef; area: "nearby" | "small" | "large"; when: WhenChoice; start_local?: string | null }) =>
      request<SimulationRecord & { when_text: string }>("POST", "/api/checks", b),
    summary: (id: string) => request<PlainSummary>("GET", `/api/simulations/${id}/summary`),
  },
  trips: {
    list: () => request<{ items: Trip[] }>("GET", "/api/trips"),
    create: (b: { name?: string; origin: PlaceRef; destination: PlaceRef; analysis_id?: string }) => request<Trip>("POST", "/api/trips", b),
    recheck: (id: string, departure = "now") => request<SimulationRecord>("POST", `/api/trips/${id}/recheck`, { departure }),
    remove: (id: string) => request<void>("DELETE", `/api/trips/${id}`),
  },
  places: {
    list: () => request<{ items: SavedPlace[] }>("GET", "/api/places"),
    create: (b: { label: string; name: string; lat: number; lon: number }) => request<SavedPlace>("POST", "/api/places", b),
    update: (id: string, b: Partial<{ label: string; name: string; lat: number; lon: number }>) => request<SavedPlace>("PATCH", `/api/places/${id}`, b),
    remove: (id: string) => request<void>("DELETE", `/api/places/${id}`),
  },
  platform: () => request<PlatformStatus>("GET", "/api/public/platform"),
  routes: {
    analyze: (b: { origin: PlaceRef; destination: PlaceRef; departure: string }) => request<SimulationRecord>("POST", "/api/routes/analyze", b),
    progress: (id: string) => request<RouteProgress>("GET", `/api/routes/${id}/progress`),
    get: (id: string) => request<RouteAnalysis>("GET", `/api/routes/${id}`),
    full: (id: string, k: number) => request<ResultsResponse>("GET", `/api/routes/${id}/route/${k}`),
    cancel: (id: string) => request<SimulationRecord>("POST", `/api/routes/${id}/cancel`),
  },
  suggest: (q: string) => request<{ source: string; results: GeoSearchResult[]; fallback_reason?: string }>("GET", `/api/geo/suggest${qs({ q })}`),
  dataSources: {
    metadata: () => request<{ sources: { id: string; name: string; role: string; licence: string; attribution: string; url: string; notes: string }[]; overpass_endpoints: string[]; nominatim_policy: string; labels: Record<string, string>; statement: string }>("GET", "/api/data-sources/metadata"),
    status: () => request<{ checked_at: string; checks: { service: string; status: string; detail: string; latency_ms: number | null }[] }>("GET", "/api/data-sources/status"),
  },

  // admin
  admin: {
    dataSources: (live = false) => request<AdminDataSources>("GET", `/api/admin/data-sources${qs({ live: live || undefined })}`),
    geoUsage: () => request<AdminGeoUsage>("GET", "/api/admin/geographic-usage"),
    dashboard: () => request<{
      users: { total: number; active: number; active_admins: number };
      simulations: Record<"total" | "completed" | "failed" | "running" | "queued" | "cancelled", number>;
      optimization_runs: number; recent_activity: AuditLog[]; storage_bytes: number | null; mode: string;
      route_analyses: number; by_kind: Record<string, number>; recent_failures: { id: string; name: string; error: string | null; created_at: string }[];
    }>("GET", "/api/admin/dashboard"),
    users: (p: { search?: string; role?: string; page?: number; page_size?: number }) => request<Page<User & { simulation_count: number }>>("GET", `/api/admin/users${qs(p)}`),
    user: (id: string) => request<{ user: User; simulation_stats: Record<string, number>; simulations: SimulationRecord[]; private_scenarios: number }>("GET", `/api/admin/users/${id}`),
    setStatus: (id: string, is_active: boolean) => request<User>("PATCH", `/api/admin/users/${id}/status`, { is_active }),
    setRole: (id: string, role: string) => request<User>("PATCH", `/api/admin/users/${id}/role`, { role }),
    resetPassword: (id: string) => request<{ user: User; temporary_password: string }>("POST", `/api/admin/users/${id}/reset-password`),
    simulations: (p: { status?: string; user_id?: string; scenario?: string; search?: string; page?: number; page_size?: number }) =>
      request<Page<SimulationRecord>>("GET", `/api/admin/simulations${qs(p)}`),
    cancel: (id: string) => request<SimulationRecord>("POST", `/api/admin/simulations/${id}/cancel`),
    scenarios: () => request<{ items: Scenario[]; private_scenario_count: number }>("GET", "/api/admin/scenarios"),
    createScenario: (b: { name: string; description: string; params: ScenarioParams; duration_h: number; time_step_min: number; published: boolean }) =>
      request<Scenario>("POST", "/api/admin/scenarios", b),
    updateScenario: (id: string, b: Record<string, unknown>) => request<Scenario>("PATCH", `/api/admin/scenarios/${id}`, b),
    deleteScenario: (id: string) => request<void>("DELETE", `/api/admin/scenarios/${id}?confirm=true`),
    analytics: () => request<{
      volume_by_day: ({ date: string; total: number } & Record<string, number | string>)[];
      completion_rate_pct: number | null;
      scenario_popularity: { scenario: string; count: number }[];
      optimization_method_usage: { method: string; count: number }[];
      peak_risk_category_distribution: { category: string; segments: number }[];
      failures: { id: string; scenario_name: string; created_at: string; error: string }[];
    }>("GET", "/api/admin/analytics"),
    optimization: () => request<{
      total: OptStats; greedy: OptStats; milp: OptStats;
      recent: { id: string; simulation_id: string; user_id: string; method: string; status: string; budget: number; resource_cost: number; baseline_exposure: number; exposure: number; improvement_pct: number; computation_time_s: number; created_at: string }[];
    }>("GET", "/api/admin/optimization"),
    health: () => request<SystemHealth>("GET", "/api/admin/system-health"),
    modelInfo: () => request<ModelInfo>("GET", "/api/admin/model-info"),
    config: () => request<{ values: SystemConfig }>("GET", "/api/admin/configuration"),
    patchConfig: (values: Partial<SystemConfig>) => request<{ values: SystemConfig; changes: Record<string, { from: unknown; to: unknown }> }>("PATCH", "/api/admin/configuration", { values }),
    audit: (p: { action?: string; actor?: string; page?: number; page_size?: number }) => request<Page<AuditLog>>("GET", `/api/admin/audit-logs${qs(p)}`),
    profile: () => request<User>("GET", "/api/admin/profile"),
  },
};

export interface OptStats {
  runs: number; succeeded: number; failed: number; avg_runtime_s: number | null; avg_utilization_pct: number | null;
  avg_baseline_exposure: number | null; avg_optimized_exposure: number | null; avg_improvement_pct: number | null;
}

/** Download a protected export through fetch so cookies + errors are handled. */
export async function downloadExport(simId: string, format: string): Promise<void> {
  const path = format === "user_pdf" ? `/api/simulations/${simId}/report`
    : format === "route_pdf" ? `/api/routes/${simId}/report`
      : format.startsWith("route_") ? `/api/routes/${simId}/export?format=${format.slice(6)}`
        : `/api/simulations/${simId}/export?format=${format}`;
  const res = await request<Response>("GET", path, undefined, { raw: true });
  const blob = await res.blob();
  const cd = res.headers.get("content-disposition") ?? "";
  const name = /filename="([^"]+)"/.exec(cd)?.[1] ?? `${simId}_${format}`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export interface SourceStats {
  source: string; requests: number; live_requests: number; cache_hits: number; succeeded: number; failed: number;
  avg_duration_ms: number | null; last_success: string | null; last_failure: string | null; last_error: string | null;
}
export interface AdminDataSources {
  status: { checked_at: string; checks: { service: string; status: string; detail: string; latency_ms: number | null }[] } | null;
  requests: SourceStats[];
  cache: Record<string, { entries: number; bytes: number; newest: string | null; oldest: string | null; items?: { key: string; cached_at: string; meta: Record<string, unknown>; bytes: number }[] }>;
  recent_failures: { id: string; ts: string; source: string; kind: string; status_code: number | null; error: string | null; detail: Record<string, unknown> }[];
  attribution: { id: string; name: string; role: string; licence: string; attribution: string; url: string; notes: string }[];
}
export interface AdminGeoUsage {
  runs: { total: number; real_world: number; synthetic: number; route_analyses?: number; real_completed: number; real_failed: number };
  weather_requests: { requests: number; failures: number; cache_hits: number; archive: { requests: number; failures: number; cache_hits: number } };
  road_requests: { requests: number; failures: number; cache_hits: number };
  geocoding_requests: { requests: number; failures: number; cache_hits: number; fallback: { requests: number; failures: number; cache_hits: number } };
  elevation_requests: { requests: number; failures: number; cache_hits: number };
  regions: { region_id: string; label: string | null; centroid: [number, number]; kind: string; area_km2: number; runs: number; last_run: string; weather_modes: Record<string, number> }[];
  data_source_distribution: { real_world_runs_by_weather_mode: Record<string, number>; synthetic_runs: number };
  freshness: Record<string, string | null>;
  failed_retrieval_jobs: { id: string; scenario_name: string; created_at: string; error: string; user_id: string }[];
}

export interface ModelInfo {
  configurable: SystemConfig;
  visibility: { formula: string; koschmieder: number; clear_air_visibility_m: number; dense_fog_visibility_m: number; beta_clear_per_m: number; k_fog_per_m: number; source: string };
  risk: { weights_in_use: Record<string, number>; code_defaults: Record<string, number>; thresholds: Record<string, number>; formula: string };
  fog_real_world: { defaults_for_simple_flow: Record<string, number | boolean>; code_defaults: Record<string, number | boolean> };
  fog_synthetic: { scenario_parameter_defaults: Record<string, number | string | boolean> };
  road_network: { all_classes: string[]; workspace_default_classes: string[]; simple_flow_classes: string[]; auto_reduce_order: string[]; max_region_km2: number; max_segments: number };
  weather: { forecast_horizon_h: number };
  optimizer: { description: string; interventions: { key: string; label: string; cost: number; effectiveness: number; capacity: number; min_duration_periods: number }[]; problem_defaults: Record<string, number>; solver: string };
}
