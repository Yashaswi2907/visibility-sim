/** Admin technical control centre: road network, weather data, fog / risk / optimiser models, 3D viewer,
 * AWS infrastructure and monitoring. Every value shown is read from the backend; every save is
 * validated server-side and written to the audit log. */
import { CheckCircle2, CircleDashed, ExternalLink, RefreshCw, XCircle } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Button, ErrorBox, Field, Input, Loading, PageHeader, Select, StatusPill } from "../../components/common/ui";
import { RealSegmentInspector, WeatherPanel } from "../../components/geo/RealPanels";
import SegmentPanel from "../../components/simulation/SegmentPanel";
import Timeline from "../../components/timeline/Timeline";
import { useAsync, useResults } from "../../hooks/useAsync";
import { api, type ModelInfo } from "../../services/api";
import { toast, usePlayback } from "../../store";
import type { GeoSearchResult, RoadNetworkResponse, SystemConfig, WeatherDatasetResponse } from "../../types/api";
import { fmtDate } from "../../utils/risk";
import { AdminAnalytics, AdminHealth, AdminOptimization } from "./AdminOps";

const GeoMap = lazy(() => import("../../components/geo/GeoMap"));
const RoadScene = lazy(() => import("../../components/scene3d/RoadScene"));
const Workspace = lazy(() => import("../user/Workspace"));

const ALL_CLASSES = ["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential",
  "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"];

// ------------------------------------------------------------------ editable config section
type FieldDef = { k: keyof SystemConfig; label: string; unit?: string; step?: number; help?: string; kind?: "number" | "bool" | "classes" | "optimizer" };

export function ConfigSection({ title, fields, note }: { title: string; fields: FieldDef[]; note?: string }) {
  const d = useAsync(() => api.admin.config(), []);
  const [vals, setVals] = useState<SystemConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  useEffect(() => { if (d.data) setVals(d.data.values); }, [d.data]);
  const changed = vals && d.data ? fields.map((f) => f.k).filter((k) => JSON.stringify(vals[k]) !== JSON.stringify(d.data!.values[k])) : [];
  const save = async () => {
    if (!vals) return;
    setBusy(true); setErr(null);
    try {
      const r = await api.admin.patchConfig(Object.fromEntries(changed.map((k) => [k, vals[k]])));
      toast.success(`Saved ${Object.keys(r.changes).length} change(s) · recorded in the audit log`);
      d.setData({ values: r.values });
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const set = (k: keyof SystemConfig, v: unknown) => setVals((x) => (x ? { ...x, [k]: v } : x));
  return (
    <section className="border border-ivory/15 rounded-[3px] p-5">
      <h2 className="font-display text-xl">{title}</h2>
      {note && <p className="text-xs text-ivory/60 mt-1 max-w-3xl">{note}</p>}
      {d.error !== null && <ErrorBox error={d.error} retry={d.reload} />}
      {!vals ? <Loading /> : (
        <>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-4 mt-4">
            {fields.map((f) => (
              <div key={f.k} className={f.kind === "classes" ? "sm:col-span-2 lg:col-span-3" : ""}>
                {f.kind === "bool" ? (
                  <label className="flex items-center gap-2 text-sm font-mono mt-6"><input type="checkbox" checked={vals[f.k] as boolean} onChange={(e) => set(f.k, e.target.checked)} />{f.label}</label>
                ) : f.kind === "classes" ? (
                  <Field label={f.label}>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-sm font-mono">
                      {ALL_CLASSES.map((c) => (
                        <label key={c} className="flex items-center gap-1.5"><input type="checkbox" checked={(vals[f.k] as string[]).includes(c)}
                          onChange={(e) => set(f.k, e.target.checked ? [...(vals[f.k] as string[]), c] : (vals[f.k] as string[]).filter((x) => x !== c))} />{c}</label>
                      ))}
                    </div>
                  </Field>
                ) : f.kind === "optimizer" ? (
                  <Field label={f.label}><Select value={vals[f.k] as string} onChange={(e) => set(f.k, e.target.value)}>{["none", "greedy", "milp", "both"].map((o) => <option key={o}>{o}</option>)}</Select></Field>
                ) : (
                  <Field label={`${f.label}${f.unit ? ` (${f.unit})` : ""}`} hint={f.help}>
                    <Input type="number" step={f.step ?? "any"} value={vals[f.k] as number} onChange={(e) => set(f.k, Number(e.target.value))} className={changed.includes(f.k) ? "border-brass" : ""} />
                  </Field>
                )}
              </div>
            ))}
          </div>
          {err !== null && <div className="mt-3"><ErrorBox error={err} /></div>}
          <div className="flex gap-2 items-center mt-4">
            <Button variant="admin" busy={busy} disabled={!changed.length} onClick={save}>Save {changed.length || ""} change{changed.length === 1 ? "" : "s"}</Button>
            <Button variant="secondary" disabled={!changed.length} onClick={() => setVals(d.data!.values)}>Discard</Button>
          </div>
        </>
      )}
    </section>
  );
}

function KV({ rows }: { rows: [string, React.ReactNode][] }) {
  return <table className="data text-xs"><tbody>{rows.map(([k, v]) => <tr key={k}><td className="font-mono w-1/2">{k}</td><td className="font-mono">{v}</td></tr>)}</tbody></table>;
}

function useModelInfo() { return useAsync(() => api.admin.modelInfo(), []); }

// ------------------------------------------------------------------ 5. road network configuration
export function AdminRoadNetwork() {
  const mi = useModelInfo();
  const [q, setQ] = useState("Connaught Place, New Delhi");
  const [results, setResults] = useState<GeoSearchResult[]>([]);
  const [center, setCenter] = useState<GeoSearchResult | null>(null);
  const [radius, setRadius] = useState(1500);
  const [classes, setClasses] = useState<string[]>(["motorway", "trunk", "primary", "secondary", "tertiary"]);
  const [net, setNet] = useState<RoadNetworkResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const search = async () => { setErr(null); try { setResults((await api.geo.search(q)).results); } catch (e) { setErr(e); } };
  const load = async (refresh = false) => {
    if (!center) return;
    setBusy(true); setErr(null);
    try {
      const reg = await api.geo.region({ kind: "circle", center: [center.lat, center.lon], radius_m: radius, label: center.name });
      setNet(await api.geo.roads(reg.region_id, classes, refresh));
    } catch (e) { setErr(e); setNet(null); } finally { setBusy(false); }
  };
  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader kicker="Road network configuration" title="OpenStreetMap roads, classes and graph"
        sub="Defaults for the simple user flow, plus a road-network explorer showing segment metadata, OSM IDs and graph statistics." />
      <ConfigSection title="Simple user flow defaults" note="Users never pick road classes. These classes and area sizes are applied automatically. If an area has more than the segment limit, the minor classes are dropped automatically (order below). Changes apply to new checks."
        fields={[{ k: "check_road_classes", label: "Road classes", kind: "classes" },
          { k: "check_radius_nearby_m", label: "'Nearby' radius", unit: "m" }, { k: "check_radius_small_m", label: "'Small area' radius", unit: "m" },
          { k: "check_radius_large_m", label: "'Larger area' radius", unit: "m" }]} />
      {mi.data && <KV rows={[["max region area", `${mi.data.road_network.max_region_km2} km²`], ["max segments per network", mi.data.road_network.max_segments],
        ["auto-reduce order", mi.data.road_network.auto_reduce_order.join(" → ")], ["workspace default classes", mi.data.road_network.workspace_default_classes.join(", ")]]} />}

      <section className="border border-ivory/15 rounded-[3px] p-5 space-y-4">
        <h2 className="font-display text-xl">Road network explorer</h2>
        <p className="text-xs text-ivory/60">Circle regions here. For rectangle and polygon regions with every option, open the <Link className="underline" to="/admin/simulation-lab">simulation lab</Link>.</p>
        <div className="flex flex-wrap gap-2">
          <Input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search place" className="max-w-sm" />
          <Button variant="secondary" onClick={search}>Search</Button>
          <select aria-label="Choose result" className="field-auto h-10 px-2 text-sm max-w-xs" value={center ? results.indexOf(center) : ""} onChange={(e) => setCenter(results[Number(e.target.value)] ?? null)}>
            <option value="">{results.length ? "choose a result" : "no results yet"}</option>
            {results.map((r, i) => <option key={i} value={i}>{r.display_name.slice(0, 70)}</option>)}
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <label className="text-sm font-mono">radius {radius} m <input type="range" min={300} max={10000} step={100} value={radius} onChange={(e) => setRadius(Number(e.target.value))} className="align-middle ml-2" /></label>
          <div className="flex flex-wrap gap-2 text-xs font-mono">{ALL_CLASSES.map((c) => (
            <label key={c} className="flex items-center gap-1"><input type="checkbox" checked={classes.includes(c)} onChange={(e) => setClasses((x) => e.target.checked ? [...x, c] : x.filter((y) => y !== c))} />{c}</label>))}</div>
          <Button variant="admin" busy={busy} disabled={!center || !classes.length} onClick={() => load(false)}>Retrieve roads</Button>
          {net && <Button variant="secondary" onClick={() => load(true)}>Bypass cache</Button>}
        </div>
        {err !== null && <ErrorBox error={err} />}
        {net && (
          <>
            <KV rows={Object.entries(net.network.stats).map(([k, v]) => [k, typeof v === "object" ? JSON.stringify(v) : String(v)])} />
            <div className="text-xs font-mono text-ivory/60">source {net.retrieval.source} · endpoint {net.retrieval.endpoint ?? "—"} · OSM base {net.retrieval.osm_base ?? "—"} · cache {net.retrieval.cache?.hit ? `hit (${Math.round(net.retrieval.cache.age_s)} s old${net.retrieval.cache.stale ? ", STALE" : ""})` : "miss"} · {net.retrieval.licence}</div>
            {net.warnings.map((w) => <div key={w} className="text-xs text-brass">{w}</div>)}
            <div className="relative h-[360px]"><Suspense fallback={null}><GeoMap className="absolute inset-0 h-full w-full" regionRing={net.region.ring} preview={net.network.segments.map((s) => ({ segment_id: s.segment_id, coords: s.coords }))} /></Suspense></div>
            <div className="max-h-[420px] overflow-auto">
              <table className="data text-xs"><thead><tr><th>Segment</th><th>OSM way</th><th>Name / ref</th><th>Class</th><th>Length</th><th>Max speed</th><th>Surface</th><th>One-way</th><th>Lanes</th><th>Bridge/tunnel</th><th>Nodes</th></tr></thead>
                <tbody>{net.network.segments.map((s) => (
                  <tr key={s.segment_id}><td className="font-mono">{s.segment_id}</td>
                    <td><a className="underline font-mono" href={`https://www.openstreetmap.org/way/${s.osm_id}`} target="_blank" rel="noreferrer">{s.osm_id}</a></td>
                    <td>{s.road_name ?? <span className="opacity-50">unavailable</span>}{s.road_ref ? ` (${s.road_ref})` : ""}</td>
                    <td className="font-mono">{s.road_class}</td><td className="font-mono">{s.length_m.toFixed(0)} m</td>
                    <td className="font-mono">{s.maxspeed_kmh ?? <span className="opacity-50">unavailable</span>}</td>
                    <td className="font-mono">{s.surface ?? <span className="opacity-50">unavailable</span>}</td>
                    <td className="font-mono">{s.oneway == null ? "—" : s.oneway ? "yes" : "no"}</td><td className="font-mono">{s.lanes ?? "—"}</td>
                    <td className="font-mono">{s.bridge ? "bridge" : s.tunnel ? "tunnel" : "—"}</td><td className="font-mono">{s.start_node}→{s.end_node}</td></tr>))}</tbody></table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ 6. weather data management
export function AdminWeather() {
  const [lat, setLat] = useState(28.6315);
  const [lon, setLon] = useState(77.2167);
  const [mode, setMode] = useState<"current" | "forecast" | "historical">("forecast");
  const [hours, setHours] = useState(24);
  const [start, setStart] = useState("2025-12-28");
  const [end, setEnd] = useState("2025-12-28");
  const [data, setData] = useState<WeatherDatasetResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const ds = useAsync(() => api.admin.dataSources(false), []);
  const fetchIt = async () => {
    setBusy(true); setErr(null);
    try {
      setData(mode === "current" ? await api.weather.current(lat, lon) : mode === "forecast" ? await api.weather.forecast(lat, lon, hours) : await api.weather.historical(lat, lon, start, end));
    } catch (e) { setErr(e); setData(null); } finally { setBusy(false); }
  };
  const weatherSources = ds.data?.requests.filter((r) => r.source.startsWith("open-meteo")) ?? [];
  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader kicker="Weather data management" title="Open-Meteo responses, provenance and cache" sub="Fetch real provider data for any coordinate. Responses are cached and every request is logged." />
      <section className="border border-ivory/15 rounded-[3px] p-5 space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Latitude"><Input type="number" step="0.0001" value={lat} onChange={(e) => setLat(Number(e.target.value))} /></Field>
          <Field label="Longitude"><Input type="number" step="0.0001" value={lon} onChange={(e) => setLon(Number(e.target.value))} /></Field>
          <Field label="Mode"><Select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}><option value="current">current</option><option value="forecast">forecast</option><option value="historical">historical (archive)</option></Select></Field>
          {mode === "forecast" && <Field label="Hours"><Input type="number" min={1} max={72} value={hours} onChange={(e) => setHours(Number(e.target.value))} /></Field>}
          {mode === "historical" && <><Field label="Start date"><Input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field><Field label="End date"><Input type="date" value={end} onChange={(e) => setEnd(e.target.value)} /></Field></>}
          <Button variant="admin" busy={busy} onClick={fetchIt}>Fetch</Button>
        </div>
        {err !== null && <ErrorBox error={err} />}
        {data && (
          <div className="grid lg:grid-cols-2 gap-5">
            <div className="bg-paper text-ink rounded p-3"><WeatherPanel data={data} /></div>
            <div className="space-y-3">
              <KV rows={[["source", data.provenance.source], ["endpoint", data.provenance.endpoint], ["data type", data.provenance.data_type], ["mode", data.provenance.mode],
                ["retrieved", fmtDate(data.provenance.retrieved_at)], ["timezone", data.provenance.timezone], ["period (local)", `${data.provenance.first_time_local} → ${data.provenance.last_time_local}`],
                ["grid points", data.provenance.grid_points.map((g) => `${g.lat}, ${g.lon} (${g.elevation_m ?? "?"} m)`).join(" | ")],
                ["available", data.provenance.available_variables.join(", ")], ["missing", data.provenance.missing_variables.join(", ") || "none"],
                ["cache", data.provenance.cache ? JSON.stringify(data.provenance.cache) : "—"], ["licence", data.provenance.licence]]} />
              <KV rows={Object.entries(data.provenance.units).map(([k, v]) => [k, v])} />
            </div>
          </div>
        )}
      </section>
      <section>
        <h2 className="font-display text-xl mb-2">Weather request log</h2>
        <table className="data text-xs"><thead><tr><th>Source</th><th>Requests</th><th>Live</th><th>Cache hits</th><th>OK</th><th>Failed</th><th>Last success</th><th>Last error</th></tr></thead>
          <tbody>{weatherSources.map((r) => <tr key={r.source}><td className="font-mono">{r.source}</td><td>{r.requests}</td><td>{r.live_requests}</td><td>{r.cache_hits}</td><td>{r.succeeded}</td><td>{r.failed}</td><td>{r.last_success ? fmtDate(r.last_success) : "—"}</td><td>{r.last_error ?? "—"}</td></tr>)}
            {!weatherSources.length && <tr><td colSpan={8} className="opacity-60">No weather requests yet.</td></tr>}</tbody></table>
        {ds.data && <div className="mt-3"><KV rows={Object.entries(ds.data.cache).filter(([k]) => k.startsWith("weather")).map(([k, c]) => [k, `${c.entries} entries · newest ${c.newest ? fmtDate(c.newest) : "—"}`])} /></div>}
        <p className="text-xs text-ivory/55 mt-2">Full provider health, failures and attribution: <Link className="underline" to="/admin/geographic-data">Geographic Data</Link>.</p>
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ 7. fog model configuration
export function AdminFogModel() {
  const mi = useModelInfo();
  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader kicker="Fog model configuration" title="Formation, diffusion, advection, dissipation"
        sub="dF/dt = a·S(RH, T−Td)·(1−F) + D·graph-diffusion − c·wind-advection − (λ + washout·precip)·F. Real-world defaults below are used by every user check. The technical workspace can still override them per run." />
      <ConfigSection title="Real-world fog model (applied to user checks)" note="Validated on the server, with ranges that match the engine. Existing runs keep the values they were computed with."
        fields={[{ k: "fog_rh_threshold_pct", label: "Humidity threshold RH₀", unit: "%" }, { k: "fog_tau_c", label: "Dew-point depression scale τ", unit: "°C" },
          { k: "fog_formation_strength", label: "Formation strength a", unit: "1/h" }, { k: "fog_dissipation_rate", label: "Dissipation λ", unit: "1/h" },
          { k: "fog_diffusion_coeff", label: "Graph diffusion D", unit: "1/h" }, { k: "fog_advection_coupling", label: "Wind advection coupling" },
          { k: "fog_washout_per_mm", label: "Precipitation washout", unit: "1/h per mm/h" }, { k: "fog_elevation_adjustment", label: "Elevation lapse-rate adjustment", kind: "bool" },
          { k: "check_time_step_min", label: "Time step", unit: "min" }]} />
      <ConfigSection title="Synthetic laboratory run defaults" fields={[{ k: "default_duration_h", label: "Default duration", unit: "h" }, { k: "default_time_step_min", label: "Default time step", unit: "min" },
        { k: "max_duration_h", label: "Maximum duration", unit: "h" }, { k: "max_network_size", label: "Maximum synthetic network size" }]} />
      {mi.error !== null && <ErrorBox error={mi.error} />}
      {mi.data && (
        <div className="grid md:grid-cols-2 gap-5">
          <div><h3 className="label-caps text-ivory/60 mb-2">Engine code defaults (real-world)</h3><KV rows={Object.entries(mi.data.fog_real_world.code_defaults).map(([k, v]) => [k, String(v)])} /></div>
          <div><h3 className="label-caps text-ivory/60 mb-2">Synthetic scenario parameter defaults</h3><KV rows={Object.entries(mi.data.fog_synthetic.scenario_parameter_defaults).map(([k, v]) => [k, String(v)])} /></div>
        </div>
      )}
      <p className="text-xs text-ivory/55">Initial conditions: in real-world mode fog starts from the provider's visibility if one is available, otherwise from zero (spin-up). Dew point uses the Magnus formula. Full equations: docs/mathematical_model.md.</p>
    </div>
  );
}

// ------------------------------------------------------------------ 8. visibility and risk models
export function AdminRiskModel() {
  const mi = useModelInfo();
  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader kicker="Visibility and risk models" title="Koschmieder visibility · weighted risk index" sub="Thresholds and weights apply to new simulations. Each run stores the values it was computed with." />
      {mi.data && (
        <div className="grid md:grid-cols-2 gap-5">
          <div><h3 className="label-caps text-ivory/60 mb-2">Visibility model (fixed in code)</h3>
            <KV rows={[["formula", mi.data.visibility.formula], ["Koschmieder constant", mi.data.visibility.koschmieder], ["clear-air visibility", `${mi.data.visibility.clear_air_visibility_m} m`],
              ["dense-fog visibility (F=1)", `${mi.data.visibility.dense_fog_visibility_m} m`], ["β clear", `${mi.data.visibility.beta_clear_per_m.toExponential(3)} /m`], ["k_fog", `${mi.data.visibility.k_fog_per_m.toExponential(3)} /m`], ["source", mi.data.visibility.source]]} /></div>
          <div><h3 className="label-caps text-ivory/60 mb-2">Risk model</h3>
            <KV rows={[["formula", mi.data.risk.formula], ["weights in use", JSON.stringify(mi.data.risk.weights_in_use)], ["code defaults", JSON.stringify(mi.data.risk.code_defaults)],
              ["categories", `Low < ${mi.data.risk.thresholds.moderate} ≤ Moderate < ${mi.data.risk.thresholds.high} ≤ High < ${mi.data.risk.thresholds.critical} ≤ Critical`]]} /></div>
        </div>
      )}
      <ConfigSection title="Risk thresholds and visibility hazard range" note="moderate < high < critical; safe visibility > minimum visibility."
        fields={[{ k: "risk_moderate", label: "Moderate threshold" }, { k: "risk_high", label: "High threshold" }, { k: "risk_critical", label: "Critical threshold" },
          { k: "v_safe_m", label: "Safe visibility", unit: "m" }, { k: "v_min_m", label: "Minimum visibility", unit: "m" }]} />
      <ConfigSection title="Risk weights" note="Must sum to 1. Visibility hazard, road hazard (class / speed / wetness) and geometry hazard (curvature / grade)."
        fields={[{ k: "risk_w_visibility", label: "w_visibility", step: 0.01 }, { k: "risk_w_road", label: "w_road", step: 0.01 }, { k: "risk_w_geometry", label: "w_geometry", step: 0.01 }]} />
    </div>
  );
}

// ------------------------------------------------------------------ 9. optimisation engine
export function AdminOptimizationEngine() {
  const mi = useModelInfo();
  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader kicker="Optimization engine" title="Greedy and MILP (HiGHS)" sub="Model formulation, interventions and the defaults used by user checks. Run monitoring is below." />
      {mi.data && (
        <>
          <pre className="text-xs whitespace-pre-wrap bg-black/30 p-4 rounded-[3px] font-mono leading-relaxed">{mi.data.optimizer.description}</pre>
          <div className="grid md:grid-cols-2 gap-5">
            <div><h3 className="label-caps text-ivory/60 mb-2">Interventions</h3>
              <table className="data text-xs"><thead><tr><th>Key</th><th>Label</th><th>Cost / period</th><th>Effectiveness</th><th>Capacity</th><th>Min periods</th></tr></thead>
                <tbody>{mi.data.optimizer.interventions.map((iv) => <tr key={iv.key}><td className="font-mono">{iv.key}</td><td>{iv.label}</td><td>{iv.cost}</td><td>{iv.effectiveness}</td><td>{iv.capacity}</td><td>{iv.min_duration_periods}</td></tr>)}</tbody></table></div>
            <div><h3 className="label-caps text-ivory/60 mb-2">Problem defaults</h3><KV rows={[...Object.entries(mi.data.optimizer.problem_defaults).map(([k, v]) => [k, String(v)] as [string, string]), ["solver", mi.data.optimizer.solver]]} /></div>
          </div>
        </>
      )}
      <ConfigSection title="Optimisation in user checks" fields={[{ k: "check_optimizer", label: "Methods run for user checks", kind: "optimizer" }, { k: "check_resource_budget", label: "Resource budget", unit: "units" },
        { k: "default_resource_budget", label: "Workspace default budget", unit: "units" }]} />
      <AdminOptimization />
    </div>
  );
}

// ------------------------------------------------------------------ 10. 3D simulation viewer
export function Admin3D() {
  const sims = useAsync(() => api.admin.simulations({ status: "COMPLETED", page_size: 100 }).then((r) => ({ ...r, items: r.items.filter((x) => x.config?.mode !== "route") })), []);
  const [id, setId] = useState<string | null>(null);
  useEffect(() => { if (!id && sims.data?.items[0]) setId(sims.data.items[0].id); }, [sims.data, id]);
  const res = useResults(id);
  const r = res.data?.result ?? null;
  const setSteps = usePlayback((s) => s.setSteps);
  useEffect(() => { if (r) setSteps(r.times_h.length); }, [r, setSteps]);
  const [method, setMethod] = useState<"milp" | "greedy" | "none">("milp");
  const opt = useMemo(() => { const x = res.data?.optimization.runs[method]; return x?.assignments ? x : null; }, [res.data, method]);
  return (
    <div className="max-w-7xl space-y-4">
      <PageHeader kicker="3D simulation controls" title="Inspect any simulation in 3D" sub="All users' completed runs, real and synthetic, with the full technical segment inspector.">
        <div className="flex gap-2">
          <select aria-label="Simulation" className="field-auto h-10 px-2 text-sm max-w-md" value={id ?? ""} onChange={(e) => setId(e.target.value)}>
            {sims.data?.items.map((s) => <option key={s.id} value={s.id}>{s.scenario_name} · {fmtDate(s.completed_at)} · {s.id}</option>)}
          </select>
          <select aria-label="Intervention overlay" className="field-auto h-10 px-2 text-sm" value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
            <option value="milp">MILP overlay</option><option value="greedy">Greedy overlay</option><option value="none">No overlay</option></select>
        </div>
      </PageHeader>
      {res.error !== null && <ErrorBox error={res.error} />}
      {!r ? <Loading /> : (
        <div className="grid lg:grid-cols-[1fr_340px] gap-4">
          <div className="bg-forest rounded-[3px] overflow-hidden"><div className="relative h-[560px]"><Suspense fallback={null}><RoadScene result={r} optimization={opt} className="h-full w-full" /></Suspense></div>
            <div className="p-3"><Timeline times={r.times_h} /></div></div>
          <div className="bg-paper text-ink rounded-[3px] max-h-[640px] overflow-y-auto">{r.mode === "real" ? <RealSegmentInspector result={r} opt={opt} /> : <SegmentPanel result={r} opt={opt} />}</div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ 12. AWS infrastructure
const ARCH: [string, string][] = [["User browser", "React SPA"], ["Amazon API Gateway", "HTTP API · /api/*"], ["AWS Lambda (API)", "FastAPI via Mangum · validates, stores job"],
  ["AWS Lambda (worker)", "async invoke · runs engine + optimiser"], ["Amazon DynamoDB", "users, simulations, scenarios, config, audit, data requests"], ["Amazon S3", "results, inputs snapshots, reports, cache"], ["Amazon CloudWatch", "Lambda logs · structured job events"]];

export function AdminAws() {
  const p = useAsync(() => api.platform(), []);
  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader kicker="AWS infrastructure" title={p.data?.mode === "AWS" ? "AWS CLOUD MODE" : "LOCAL MODE"}
        sub="Service status is verified by this running server. Nothing is shown as working just because an environment variable exists.">
        <Button variant="secondary" onClick={p.reload}><RefreshCw className="size-3.5" />Re-check</Button>
      </PageHeader>
      {p.error !== null && <ErrorBox error={p.error} />}
      {p.data && (
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3">
          {p.data.services.map((s) => (
            <div key={s.id} className="border border-ivory/15 rounded-[3px] p-4">
              <div className="flex items-center justify-between"><span className="font-mono">{s.name}</span>
                <span className={`text-[10.5px] font-mono px-1.5 py-0.5 rounded-[2px] border ${s.status === "IMPLEMENTED" ? "border-mint text-mint" : s.status === "CONFIGURED" ? "border-brass text-brass" : "border-vermilion text-vermilion"}`}>{s.status}</span></div>
              <div className="flex items-start gap-1.5 mt-2 text-xs text-ivory/70">{s.verified ? <CheckCircle2 className="size-4 text-mint shrink-0" /> : s.status === "CONFIGURED" ? <CircleDashed className="size-4 text-brass shrink-0" /> : <XCircle className="size-4 text-vermilion shrink-0" />}{s.detail}</div>
              {s.kind === "tooling" && <div className="text-[10px] text-ivory/45 mt-1">deployment tool, not a runtime service</div>}
            </div>
          ))}
        </div>
      )}
      <section>
        <h2 className="font-display text-xl mb-2">Deployed architecture (infrastructure/template.yaml)</h2>
        <ol className="grid md:grid-cols-7 gap-2 text-xs">{ARCH.map(([a, b], i) => <li key={a} className="border border-ivory/15 rounded-[3px] p-2"><div className="text-[10px] text-ivory/40">{i + 1}</div><div className="font-mono">{a}</div><div className="text-ivory/60 mt-1">{b}</div></li>)}</ol>
        <p className="text-xs text-ivory/55 mt-2">Long runs stay asynchronous: the API Lambda answers 202 and the worker Lambda (300 s timeout) processes the job. Steps: docs/AWS_deployment.md · <Link className="underline" to="/aws">public architecture page</Link> <ExternalLink className="inline size-3" />.</p>
      </section>
      <AdminHealth />
    </div>
  );
}

// ------------------------------------------------------------------ 13. system monitoring
export function AdminMonitoring() {
  const h = useAsync(() => api.admin.health(), []);
  const ds = useAsync(() => api.admin.dataSources(false), []);
  return (
    <div className="max-w-6xl space-y-6">
      <PageHeader kicker="System monitoring" title="Backend, database, jobs and data sources" sub="Live checks from this server and statistics from the request and simulation logs." />
      <div className="grid md:grid-cols-2 gap-4">
        <section className="border border-ivory/15 rounded-[3px] p-4"><h2 className="font-display text-lg mb-2">Service checks</h2>
          {h.error !== null ? <ErrorBox error={h.error} /> : !h.data ? <Loading /> :
            <table className="data text-xs"><tbody>{h.data.checks.map((c) => <tr key={c.service}><td className="font-mono">{c.service}</td><td><StatusPill status={c.status} /></td><td className="font-mono">{c.latency_ms == null ? "—" : `${c.latency_ms} ms`}</td><td className="opacity-75">{String(c.detail)}</td></tr>)}</tbody></table>}
          {h.data && <div className="text-xs font-mono text-ivory/60 mt-2">mode {h.data.mode} · dispatcher {h.data.job_dispatcher} · overall {h.data.overall}</div>}</section>
        <section className="border border-ivory/15 rounded-[3px] p-4"><h2 className="font-display text-lg mb-2">External data sources</h2>
          {!ds.data ? <Loading /> : <table className="data text-xs"><tbody>{ds.data.requests.map((r) => <tr key={r.source}><td className="font-mono">{r.source}</td><td>{r.succeeded} ok / {r.failed} failed</td><td>{r.avg_duration_ms == null ? "—" : `${r.avg_duration_ms} ms`}</td><td className="opacity-75">{r.last_error ?? ""}</td></tr>)}
            {!ds.data.requests.length && <tr><td className="opacity-60">No provider requests yet.</td></tr>}</tbody></table>}</section>
      </div>
      <AdminAnalytics />
    </div>
  );
}

// ------------------------------------------------------------------ simulation lab (full technical workspace)
export function AdminSimulationLab() {
  return (
    <div className="bg-paper text-ink rounded-[3px] p-5 md:p-8">
      <Suspense fallback={<Loading />}><Workspace /></Suspense>
    </div>
  );
}

export type { ModelInfo };
