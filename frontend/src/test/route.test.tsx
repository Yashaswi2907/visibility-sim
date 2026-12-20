import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import AnalysisExperience from "../components/route/AnalysisExperience";
import PlaceInput from "../components/route/PlaceInput";
import RouteResults from "../components/route/RouteResults";
import { api } from "../services/api";
import type { RouteAnalysis, RouteOption, RouteSegment } from "../types/api";
import { sim } from "./fixtures";

vi.mock("../components/route/RouteMap", () => ({
  default: (p: { routes: RouteOption[]; selected: number; onSelectRoute: (i: number) => void }) => (
    <div data-testid="route-map">{p.routes.map((r) => <button key={r.index} onClick={() => p.onSelectRoute(r.index)}>map-{r.name}</button>)} selected:{p.selected}</div>),
  LEVEL_COLOR: { low: "#2fbf71", moderate: "#f2b134", high: "#f07a2a", critical: "#e23d3d" },
}));
vi.mock("../components/route/WinterScene", () => ({ default: () => <div data-testid="winter-scene" /> }));
vi.mock("../components/scene3d/RoadScene", () => ({ default: () => <div /> }));

beforeAll(() => {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  globalThis.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } } as unknown as typeof IntersectionObserver;
});
afterEach(() => vi.restoreAllMocks());

const seg = (i: number, level: RouteSegment["level"], vis: number): RouteSegment => ({
  id: `R0-S00${i}`, name: "Kalka Bypass", ref: "NH5", label: "NH5 · Kalka Bypass", coords: [[30.8, 76.9], [30.81, 76.91]], length_m: 5000, start_km: i * 5,
  eta_local: "2025-12-28T04:10", eta_h: 1.1, risk: level === "high" ? 62 : 12, level, visibility_m: vis, fog: 0.4, factor: "visibility",
  factor_text: "Reduced visibility due to modelled fog", trend: "rising", temperature_c: 7.1, humidity_pct: 100, wind_ms: 0.3,
  precip_mm_h: 0, snowfall_cm_h: 0, road_wetness: 0.5, weather_point_km: 3.2, elevation_m: 280, speed_kmh: 60,
});
function analysis(): RouteAnalysis {
  const m = (high: number) => ({ mean_risk: high ? 30 : 8, max_risk: high ? 62 : 12, pct_high_or_worse: high ? 25 : 0, pct_critical: 0, high_km: high, critical_km: 0,
    min_visibility_m: high ? 120 : 20000, mean_visibility_m: 9000, segments: 2, segment_counts: { low: 1, moderate: 0, high: high ? 1 : 0, critical: 0 },
    km_by_level: { low: 5, moderate: 0, high: high ? 5 : 0, critical: 0 }, min_temperature_c: 6.8, max_humidity_pct: 100, max_wind_ms: 1.2,
    any_precip: false, any_snowfall: false, max_weather_point_km: 6 });
  return {
    simulation: sim("sim_r"), kind: "route_analysis", origin: { name: "Delhi", lat: 28.61, lon: 77.2 }, destination: { name: "Shimla", lat: 31.1, lon: 77.17 },
    departure_local: "2025-12-28T03:00", departure_choice: "2025-12-28T03:00", weather_mode: "historical", timezone: "Asia/Kolkata",
    routing: { provider: "osrm", provider_name: "OSRM (OpenStreetMap data)", licence: "© OpenStreetMap contributors", alternatives_returned: 3 },
    weather: { source: "Open-Meteo", data_type: "Historical", mode: "historical", retrieved_at: "2026-12-20T00:00:00Z", timezone: "Asia/Kolkata", licence: "CC BY 4.0", missing_variables: [] },
    weather_points: 30, ranking: [1, 0], recommended: 1,
    explanation: "Route B is recommended because its evaluated road sections have lower modelled winter-risk exposure: compared with Route A: 5.0 km less high-risk road.",
    notes: [], single_route_note: null,
    aggregation: { formula: "score = …", a_high: 0.5, a_crit: 1, a_peak: 0.25, tie_margin: 3, risk_at: "arrival" },
    thresholds: { moderate: 25, high: 50, critical: 75 }, assumptions: ["a"], runtime_s: 2,
    routes: [
      { index: 0, name: "Route A", provider_summary: null, distance_m: 385537, duration_s: 17779, coords: [[28.6, 77.2], [31.1, 77.17]], evaluated: true, rank: 2, score: 45,
        overall_level: "high", metrics: m(5), segments: [seg(0, "low", 20000), seg(1, "high", 120)],
        windows: [{ from_km: 5, to_km: 10, from_local: "2025-12-28T04:10", to_local: "2025-12-28T04:20", names: ["NH5 · Kalka Bypass"], worst: "high", min_visibility_m: 120 }],
        advice: [{ key: "speed", icon: "gauge", title: "Reduce speed", text: "Slow down where visibility drops.", why: "Stopping distance grows with speed." },
          { key: "lights", icon: "lightbulb", title: "Use low beams", text: "Low beams, not high beams.", why: "Glare." },
          { key: "distance", icon: "ruler", title: "Keep distance", text: "Leave extra space.", why: "Braking." }], summary_names: ["NH44"] },
      { index: 1, name: "Route B", provider_summary: null, distance_m: 401227, duration_s: 19385, coords: [[28.6, 77.2], [31.1, 77.17]], evaluated: true, rank: 1, score: 9,
        overall_level: "low", metrics: m(0), segments: [seg(0, "low", 20000)], windows: [],
        advice: [{ key: "calm", icon: "check", title: "Conditions look calm", text: "No raised winter risk is estimated on this route.", why: "x" },
          { key: "recheck", icon: "refresh", title: "Check again before leaving", text: "Re-run the analysis if the weather changes.", why: "y" }], summary_names: [] },
      { index: 2, name: "Route C", provider_summary: null, distance_m: 410000, duration_s: 20000, coords: [[28.6, 77.2], [31.1, 77.17]], evaluated: false, unevaluated_reason: "'wind_direction_10m' is unavailable from the provider" },
    ],
  };
}

describe("route results", () => {
  it("leads with the recommended route, keeps alternatives, and updates on selection", async () => {
    vi.spyOn(api.routes, "get").mockResolvedValue(analysis());
    render(<MemoryRouter><RouteResults simId="sim_r" /></MemoryRouter>);
    expect(await screen.findByText(/Route B is recommended because/)).toBeInTheDocument();
    const cards = screen.getAllByRole("button", { pressed: true });
    expect(cards[0]).toHaveTextContent("Route B");
    expect(within(cards[0]).getByText("Recommended")).toBeInTheDocument();
    expect(screen.getByText("Conditions look calm")).toBeInTheDocument();
    expect(screen.getByText(/No high-risk sections are estimated on Route B/)).toBeInTheDocument();
    // the unevaluated route is shown as such and never ranked
    expect(screen.getByText(/Not evaluated: 'wind_direction_10m'/)).toBeInTheDocument();
    // select the alternative from the comparison panel
    await userEvent.click(screen.getByRole("button", { name: /Route A.*High estimated winter risk/s }));
    expect(screen.getByText("Reduce speed")).toBeInTheDocument();
    expect(screen.queryByText("Conditions look calm")).not.toBeInTheDocument();
    expect(screen.getByText(/km 5–10 · NH5 · Kalka Bypass/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Why this matters/ })).toHaveLength(3);
    const link = screen.getByRole("link", { name: /Start Route A in Google Maps/ });
    expect(link.getAttribute("href")).toContain("google.com/maps/dir/?api=1");
  });
});

describe("analysis experience", () => {
  it("shows only stages the backend reported as done and real counts", async () => {
    vi.spyOn(api.routes, "progress").mockResolvedValue({ status: "RUNNING", error: null, stage: 2, updated_at: null,
      stages: ["Finding available routes", "Collecting weather information", "Examining road conditions", "Estimating fog and visibility", "Comparing winter-related risks", "Preparing your recommendation"],
      detail: { routes_found: 2, weather_points: 34, segments: 157 } });
    render(<AnalysisExperience simId="s" title="Delhi → Shimla" onDone={() => {}} onRetry={() => {}} />);
    expect(await screen.findByText("34")).toBeInTheDocument();
    expect(screen.getByText("Routes found").nextSibling).toHaveTextContent("2");
    expect(screen.getByText("Preparing your winter-safe journey…")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\d+\s?%/);           // no invented percentages
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });
  it("reports a failure honestly with a retry", async () => {
    vi.spyOn(api.routes, "progress").mockResolvedValue({ status: "FAILED", error: "Data retrieval failed (osrm): HTTP 503", stage: 0, updated_at: null, stages: ["a"], detail: {} });
    const retry = vi.fn();
    render(<AnalysisExperience simId="s" title="x" onDone={() => {}} onRetry={retry} />);
    expect(await screen.findByText(/HTTP 503/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Try again/ }));
    expect(retry).toHaveBeenCalled();
  });
});

describe("place input", () => {
  it("suggests real places while typing and selects one", async () => {
    const spy = vi.spyOn(api, "suggest").mockResolvedValue({ source: "photon", results: [{ name: "Shimla", display_name: "Shimla, Himachal Pradesh, India", lat: 31.1, lon: 77.17, type: "city", country: "India", region: "Himachal Pradesh", source: "photon" } as never] });
    const onChange = vi.fn();
    render(<PlaceInput label="Destination" placeholder="Where do you want to go?" value={null} onChange={onChange} accent="#f00" />);
    await userEvent.type(screen.getByPlaceholderText("Where do you want to go?"), "shim");
    await waitFor(() => expect(spy).toHaveBeenCalledWith("shim"), { timeout: 2000 });
    await act(async () => { await userEvent.click(await screen.findByRole("button", { name: /Shimla, Himachal Pradesh/ })); });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ name: "Shimla", lat: 31.1, lon: 77.17 }));
  });
});

describe("saved places", () => {
  it("lists, adds and offers saved places as one-tap route choices", async () => {
    const { default: Places } = await import("../pages/user/Places");
    vi.spyOn(api.places, "list").mockResolvedValue({ items: [{ id: "plc_1", label: "Home", name: "Connaught Place, New Delhi", lat: 28.63, lon: 77.21, created_at: "", updated_at: "" }] });
    render(<MemoryRouter><Places /></MemoryRouter>);
    expect(await screen.findByText("Home")).toBeInTheDocument();
    expect(screen.getByText("Connaught Place, New Delhi")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Start here/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Add a place/ }));
    expect(screen.getByPlaceholderText("e.g. Home")).toBeInTheDocument();
  });

  it("route form shows saved places as chips that fill the start", async () => {
    const { default: RouteForm } = await import("../components/route/RouteForm");
    vi.spyOn(api.places, "list").mockResolvedValue({ items: [{ id: "plc_1", label: "Work", name: "Cyber City, Gurugram", lat: 28.49, lon: 77.09, created_at: "", updated_at: "" }] });
    render(<MemoryRouter><RouteForm onStarted={() => {}} /></MemoryRouter>);
    await userEvent.click(await screen.findByRole("button", { name: "Work" }));
    expect((screen.getByPlaceholderText("Where are you starting from?") as HTMLInputElement).value).toBe("Cyber City, Gurugram");
  });
});
