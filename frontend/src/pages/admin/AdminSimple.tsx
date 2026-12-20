/** Simplified Admin Portal: five clear sections that reuse the existing technical tools. */
import { ChevronDown } from "lucide-react";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { ErrorBox, Loading, PageHeader, StatusPill } from "../../components/common/ui";
import { LEVEL_COLOR } from "../../components/route/RouteMap";
import { useAsync } from "../../hooks/useAsync";
import { api } from "../../services/api";
import type { RouteAnalysis } from "../../types/api";
import { fmtDate } from "../../utils/risk";
import { AdminSimulations } from "./AdminCore";
import { AdminAnalytics, AdminAudit, AdminConfig, AdminOptimization, AdminScenarios } from "./AdminOps";
import AdminRealWorld from "./AdminRealWorld";
import { Admin3D, AdminAws, AdminFogModel, AdminMonitoring, AdminOptimizationEngine, AdminRiskModel, AdminRoadNetwork, AdminSimulationLab, AdminWeather, ConfigSection } from "./AdminTech";

const RouteMap = lazy(() => import("../../components/route/RouteMap"));

export function Collapsible({ title, sub, children, open: initial = false }: { title: string; sub?: string; children: ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(initial);
  return (
    <section className="border border-ivory/15 rounded-[10px]">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="w-full flex items-center justify-between gap-3 px-5 py-4 text-left">
        <span><span className="font-display text-lg block">{title}</span>{sub && <span className="text-xs text-ivory/55">{sub}</span>}</span>
        <ChevronDown className={`size-5 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div className="px-5 pb-5">{children}</div>}
    </section>
  );
}

function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: [T, string][] }) {
  return (
    <div className="flex flex-wrap gap-1 border-b border-ivory/15 mb-5" role="tablist">
      {items.map(([v, l]) => (
        <button key={v} role="tab" aria-selected={value === v} onClick={() => onChange(v)}
          className={`px-4 py-2.5 text-sm -mb-px border-b-2 ${value === v ? "border-brass text-brass" : "border-transparent text-ivory/60 hover:text-ivory"}`}>{l}</button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ route analysis inspector
function RouteInspector() {
  const list = useAsync(() => api.admin.simulations({ scenario: "route", page_size: 100 }), []);
  const [id, setId] = useState<string | null>(null);
  useEffect(() => { const first = list.data?.items.find((s) => s.status === "COMPLETED"); if (!id && first) setId(first.id); }, [list.data, id]);
  const d = useAsync(() => (id ? api.routes.get(id) : Promise.resolve(null as RouteAnalysis | null)), [id]);
  const [k, setK] = useState<number | null>(null);
  useEffect(() => { if (d.data) setK(d.data.recommended); }, [d.data]);
  const failed = list.data?.items.filter((s) => s.status === "FAILED") ?? [];
  const a = d.data;
  const r = a?.routes.find((x) => x.index === k);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3 items-center">
        <select aria-label="Route analysis" value={id ?? ""} onChange={(e) => setId(e.target.value)} className="field-auto h-10 px-2 text-sm max-w-xl">
          {list.data?.items.filter((s) => s.status === "COMPLETED").map((s) => <option key={s.id} value={s.id}>{s.scenario_name} · {fmtDate(s.created_at)} · {s.id}</option>)}
        </select>
        {!list.data?.items.length && <span className="text-sm text-ivory/55">No route analyses yet.</span>}
      </div>
      {d.error !== null && <ErrorBox error={d.error} />}
      {a && (
        <>
          <div className="grid md:grid-cols-4 gap-3 text-xs font-mono">
            <div>routing: {a.routing.provider_name} ({a.routing.alternatives_returned} returned)</div>
            <div>departure: {a.departure_local} · {a.weather_mode}</div>
            <div>weather: {a.weather.data_type} · {a.weather_points} points · retrieved {fmtDate(a.weather.retrieved_at)}</div>
            <div>runtime {a.runtime_s}s · {a.aggregation.formula}</div>
          </div>
          <table className="data text-xs"><thead><tr><th>Route</th><th>Rank</th><th>Score</th><th>Mean risk</th><th>Max</th><th>% high</th><th>% critical</th><th>High km</th><th>Min vis</th><th>Distance</th><th>Time</th><th>Max weather-point km</th><th>Status</th></tr></thead>
            <tbody>{a.routes.map((x) => (
              <tr key={x.index} onClick={() => setK(x.index)} className={`cursor-pointer ${x.index === k ? "bg-brass/10" : ""}`}>
                <td className="font-mono">{x.name}{x.index === a.recommended ? " ★" : ""}</td><td>{x.rank ?? "—"}</td><td>{x.score ?? "—"}</td>
                <td>{x.metrics?.mean_risk ?? "—"}</td><td>{x.metrics?.max_risk ?? "—"}</td><td>{x.metrics?.pct_high_or_worse ?? "—"}</td><td>{x.metrics?.pct_critical ?? "—"}</td>
                <td>{x.metrics?.high_km ?? "—"}</td><td>{x.metrics?.min_visibility_m ?? "—"}</td><td>{(x.distance_m / 1000).toFixed(1)} km</td><td>{Math.round(x.duration_s / 60)} min</td>
                <td>{x.metrics?.max_weather_point_km ?? "—"}</td><td>{x.evaluated ? "evaluated" : `NOT EVALUATED: ${x.unevaluated_reason}`}</td></tr>))}</tbody></table>
          <p className="text-sm text-ivory/75">{a.explanation}</p>
          <div className="relative h-[380px] rounded overflow-hidden"><Suspense fallback={null}><RouteMap className="absolute inset-0" routes={a.routes} selected={k} recommended={a.recommended} onSelectRoute={setK} origin={a.origin} destination={a.destination} /></Suspense></div>
          {r?.segments && (
            <div className="max-h-[420px] overflow-auto">
              <table className="data text-xs"><thead><tr><th>Segment</th><th>Road</th><th>km</th><th>Arrival</th><th>Risk</th><th>Vis m</th><th>Fog</th><th>Factor</th><th>T °C</th><th>RH %</th><th>Wind</th><th>Precip</th><th>Snow</th><th>Wet</th><th>Elev</th><th>Speed</th><th>WX pt km</th></tr></thead>
                <tbody>{r.segments.map((s) => (
                  <tr key={s.id}><td className="font-mono">{s.id}</td><td>{s.label ?? "—"}</td><td>{s.start_km}</td><td className="font-mono">{s.eta_local.slice(11)}</td>
                    <td><span className="inline-block size-2 rounded-full mr-1" style={{ background: LEVEL_COLOR[s.level] }} />{s.risk}</td><td>{s.visibility_m}</td><td>{s.fog}</td><td>{s.factor}</td>
                    <td>{s.temperature_c}</td><td>{s.humidity_pct}</td><td>{s.wind_ms}</td><td>{s.precip_mm_h ?? "n/a"}</td><td>{s.snowfall_cm_h ?? "n/a"}</td><td>{s.road_wetness}</td>
                    <td>{s.elevation_m ?? "n/a"}</td><td>{s.speed_kmh ?? "—"}</td><td>{s.weather_point_km}</td></tr>))}</tbody></table>
            </div>
          )}
          <details className="text-xs text-ivory/70"><summary className="cursor-pointer">Assumptions</summary><ul className="list-disc pl-5 mt-2 space-y-1">{a.assumptions.map((x) => <li key={x}>{x}</li>)}</ul></details>
        </>
      )}
      {failed.length > 0 && (
        <div><h3 className="font-display text-lg mt-4 mb-2">Failed route analyses</h3>
          <table className="data text-xs"><tbody>{failed.map((s) => <tr key={s.id}><td className="font-mono">{fmtDate(s.created_at)}</td><td>{s.scenario_name}</td><td><StatusPill status={s.status} /></td><td className="text-vermilion">{s.error}</td></tr>)}</tbody></table></div>
      )}
    </div>
  );
}

type SimTab = "records" | "routes" | "activity" | "scenarios" | "lab";
type RiskTab = "optimization" | "twin" | "risk" | "fog" | "solver";
/** 3 · Route & Simulation Activity: what ran, for whom, how it went. */
export function AdminRouteSim() {
  const [p, setP] = useSearchParams();
  const tab = (p.get("tab") as SimTab) || "records";
  return (
    <div className="max-w-7xl">
      <PageHeader kicker="Route & simulation activity" title="Every analysis, who ran it and how it went"
        sub="Route analyses, place checks and synthetic runs: status, timing, results and errors. Open a route analysis to see its segments and weather inputs." />
      <Tabs value={tab} onChange={(t) => setP({ tab: t })} items={[["records", "All jobs"], ["routes", "Route analyses"], ["activity", "Activity over time"], ["scenarios", "Scenarios"], ["lab", "Simulation lab"]]} />
      {tab === "records" && <AdminSimulations />}
      {tab === "routes" && <RouteInspector />}
      {tab === "activity" && <AdminAnalytics />}
      {tab === "scenarios" && <AdminScenarios />}
      {tab === "lab" && <AdminSimulationLab />}
    </div>
  );
}

/** 5 · Risk & Optimization: model outputs, digital twin, Greedy/MILP results. */
export function AdminRiskOptimization() {
  const [p, setP] = useSearchParams();
  const tab = (p.get("tab") as RiskTab) || "optimization";
  return (
    <div className="max-w-7xl">
      <PageHeader kicker="Risk & optimization" title="Fog, visibility, risk and resource planning"
        sub="Inspect the risk engine's outputs on a 3D digital twin, and compare baseline exposure with Greedy and MILP intervention plans." />
      <Tabs value={tab} onChange={(t) => setP({ tab: t })} items={[["optimization", "Greedy / MILP runs"], ["twin", "3D digital twin"], ["risk", "Risk model"], ["fog", "Fog & visibility model"], ["solver", "Optimizer"]]} />
      {tab === "optimization" && <AdminOptimization />}
      {tab === "twin" && <Admin3D />}
      {tab === "risk" && <AdminRiskModel />}
      {tab === "fog" && <AdminFogModel />}
      {tab === "solver" && <AdminOptimizationEngine />}
    </div>
  );
}

// ------------------------------------------------------------------ data sources
export function AdminDataSources() {
  return (
    <div className="max-w-6xl space-y-5">
      <AdminRealWorld />
      <Collapsible title="Weather data explorer" sub="Fetch raw Open-Meteo data for any coordinate: provenance, units, missing variables"><AdminWeather /></Collapsible>
      <Collapsible title="Road network explorer" sub="OpenStreetMap roads, classes, OSM IDs, speed limits and graph statistics"><AdminRoadNetwork /></Collapsible>
    </div>
  );
}

// ------------------------------------------------------------------ model settings
export function AdminModelSettings() {
  const mi = useAsync(() => api.admin.modelInfo(), []);
  return (
    <div className="max-w-6xl space-y-5">
      <PageHeader kicker="Model settings" title="How risk is estimated and how routes are ranked" sub="Every change is checked by the server and recorded in the audit log. Existing results keep the settings they were calculated with." />
      <ConfigSection title="Route ranking" note="How a route's risk is summarised. Lower score = lower estimated winter risk. score = average risk + a_high × (% of route at high or worse) + a_crit × (% at critical) + a_peak × (worst section above the high threshold)."
        fields={[{ k: "route_w_high_pct", label: "a_high · weight for high-risk share", help: "How much each % of high-risk road adds" },
          { k: "route_w_critical_pct", label: "a_crit · weight for critical share", help: "Extra weight for critical road" },
          { k: "route_w_peak", label: "a_peak · worst-section weight", help: "Penalises one very dangerous section" },
          { k: "route_tie_margin", label: "Similarity margin", unit: "points", help: "Routes closer than this count as equally safe; the faster one is recommended" },
          { k: "route_segment_target_km", label: "Segment length", unit: "km", help: "Routes are split into sections of about this length" },
          { k: "route_weather_spacing_km", label: "Weather point spacing", unit: "km", help: "Distance between weather samples along routes" }]} />
      <ConfigSection title="Forecast window and time step" fields={[
        { k: "check_time_step_min", label: "Simulation time step", unit: "min", help: "Smaller = smoother timeline, slower" },
        { k: "route_spinup_h", label: "Fog spin-up before departure", unit: "h", help: "Hours simulated before you leave so fog can form" },
        { k: "default_duration_h", label: "Default duration (lab)", unit: "h" }, { k: "max_duration_h", label: "Maximum duration", unit: "h" }]} />
      <ConfigSection title="Risk thresholds" note="The safety levels shown to users: moderate < high < critical."
        fields={[{ k: "risk_moderate", label: "Moderate from", help: "Risk score 0–100" }, { k: "risk_high", label: "High from" }, { k: "risk_critical", label: "Critical from" },
          { k: "v_safe_m", label: "Visibility considered safe", unit: "m", help: "No visibility penalty above this" }, { k: "v_min_m", label: "Visibility at full penalty", unit: "m" }]} />
      <ConfigSection title="Risk weighting" note="Must add up to 1. Visibility = fog effect; road = wet or icy surface; geometry = curves and gradients at travel speed."
        fields={[{ k: "risk_w_visibility", label: "Visibility weight", step: 0.01 }, { k: "risk_w_road", label: "Road-surface weight", step: 0.01 }, { k: "risk_w_geometry", label: "Geometry weight", step: 0.01 }]} />
      <Collapsible title="Fog model parameters" sub="How fog forms, spreads and clears in the simulation">
        <ConfigSection title="Fog model" note="Fog forms when humidity is above RH₀ and air is near its dew point; it spreads to connected road sections, drifts with the wind, and clears over time or with rain."
          fields={[{ k: "fog_rh_threshold_pct", label: "Humidity threshold RH₀", unit: "%", help: "Fog can start forming above this humidity" },
            { k: "fog_tau_c", label: "Dew-point closeness τ", unit: "°C", help: "How close temperature must be to the dew point" },
            { k: "fog_formation_strength", label: "Formation rate", unit: "1/h", help: "How fast fog builds up" },
            { k: "fog_dissipation_rate", label: "Clearing rate", unit: "1/h", help: "How fast fog thins out" },
            { k: "fog_diffusion_coeff", label: "Spread to neighbouring roads", unit: "1/h" },
            { k: "fog_advection_coupling", label: "Drift with wind" },
            { k: "fog_washout_per_mm", label: "Clearing by rain", unit: "per mm/h" },
            { k: "fog_elevation_adjustment", label: "Adjust temperature for elevation", kind: "bool" }]} />
      </Collapsible>
      <Collapsible title="Visibility model (read-only)" sub="Koschmieder's law, fixed in code">
        {mi.data ? <table className="data text-xs"><tbody>{[["Formula", mi.data.visibility.formula], ["Clear-air visibility", `${mi.data.visibility.clear_air_visibility_m} m`], ["Dense-fog visibility", `${mi.data.visibility.dense_fog_visibility_m} m`], ["Risk formula", mi.data.risk.formula]].map(([k, v]) => <tr key={k}><td>{k}</td><td className="font-mono">{v}</td></tr>)}</tbody></table> : <Loading />}
      </Collapsible>
      <Collapsible title="Place checks, optimisation and limits" sub="Defaults for single-place checks, Greedy/MILP planning and job limits"><AdminConfig /></Collapsible>
      <Collapsible title="Optimiser formulation (read-only)" sub="Decision variables, objective, constraints, interventions">
        {mi.data && <><pre className="text-xs whitespace-pre-wrap bg-black/30 p-3 rounded font-mono">{mi.data.optimizer.description}</pre>
          <table className="data text-xs mt-3"><thead><tr><th>Intervention</th><th>Cost/period</th><th>Effectiveness</th><th>Capacity</th></tr></thead>
            <tbody>{mi.data.optimizer.interventions.map((iv) => <tr key={iv.key}><td>{iv.label}</td><td>{iv.cost}</td><td>{iv.effectiveness}</td><td>{iv.capacity}</td></tr>)}</tbody></table></>}
      </Collapsible>
    </div>
  );
}

// ------------------------------------------------------------------ AWS & system status
/** 7 · AWS & System Health */
export function AdminSystem() {
  return (
    <div className="max-w-6xl space-y-5">
      <AdminAws />
      <Collapsible title="Monitoring" sub="Job throughput, failures and runtime from the database"><AdminMonitoring /></Collapsible>
    </div>
  );
}

/** 8 · Audit Logs */
export function AdminAuditLogs() {
  return (
    <div className="max-w-7xl">
      <PageHeader kicker="Audit logs" title="Who did what, and when"
        sub="Sign-ins (password and Google), registrations, role and status changes, password resets, configuration changes and simulation actions. Passwords, tokens and secrets are never logged." />
      <AdminAudit />
    </div>
  );
}
