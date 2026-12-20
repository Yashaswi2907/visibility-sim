import { ChevronLeft, ChevronRight, CloudSun, Loader2, MapPin, Play, Route, Search } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Button, ErrorBox, Field, Input, Segmented, Select, StatusPill, Tip } from "../../components/common/ui";
import type { DrawMode } from "../../components/geo/GeoMap";
import { RealSegmentInspector, SourceTag, WeatherPanel } from "../../components/geo/RealPanels";
import { sampleAt } from "../../components/scene3d/geometry";
import { TIPS } from "../../components/simulation/SegmentPanel";
import Timeline from "../../components/timeline/Timeline";
import { usePoll, useResults } from "../../hooks/useAsync";
import { api } from "../../services/api";
import { toast, usePlayback } from "../../store";
import type { GeoSearchResult, OptimizerChoice, RegionDef, RegionSummary, RoadNetworkResponse, SimulationResult, WeatherDatasetResponse } from "../../types/api";
import { fmtDate, fmtVis } from "../../utils/risk";

const GeoMap = lazy(() => import("../../components/geo/GeoMap"));
const RoadScene = lazy(() => import("../../components/scene3d/RoadScene"));

const CLASS_OPTIONS: { key: string; label: string; group: "major" | "minor" | "link" }[] = [
  { key: "motorway", label: "Motorway", group: "major" }, { key: "trunk", label: "Trunk", group: "major" },
  { key: "primary", label: "Primary", group: "major" }, { key: "secondary", label: "Secondary", group: "major" },
  { key: "tertiary", label: "Tertiary", group: "major" }, { key: "unclassified", label: "Unclassified", group: "minor" },
  { key: "residential", label: "Residential", group: "minor" }, { key: "motorway_link", label: "Motorway links", group: "link" },
  { key: "trunk_link", label: "Trunk links", group: "link" }, { key: "primary_link", label: "Primary links", group: "link" },
  { key: "secondary_link", label: "Secondary links", group: "link" }, { key: "tertiary_link", label: "Tertiary links", group: "link" },
];
const DEFAULT_CLASSES = ["motorway", "trunk", "primary", "secondary", "tertiary", "motorway_link", "trunk_link", "primary_link"];

function isoDaysAgo(n: number) { return new Date(Date.now() - n * 864e5).toISOString().slice(0, 10); }

function Step({ n, title, done, children }: { n: number; title: string; done?: boolean; children: React.ReactNode }) {
  return (
    <section className="border-t border-ink/10 pt-4">
      <div className="flex items-center gap-2 mb-2">
        <span className={`size-5 grid place-items-center rounded-full font-mono text-[10px] ${done ? "bg-sage text-forest" : "bg-forest text-ivory"}`}>{n}</span>
        <h2 className="font-display text-base">{title}</h2>
      </div>
      {children}
    </section>
  );
}

function Telemetry({ result }: { result: SimulationResult }) {
  const frame = usePlayback((s) => s.frame);
  const n = result.network.segments.length;
  let fog = 0, vmin = Infinity, high = 0;
  for (let i = 0; i < n; i++) {
    fog += sampleAt(result.series.fog, frame, i);
    vmin = Math.min(vmin, sampleAt(result.series.visibility_m, frame, i));
    if (sampleAt(result.series.risk, frame, i) >= result.thresholds.high) high++;
  }
  const k = Math.min(result.times_h.length - 1, Math.round(frame));
  const t0 = result.series.temperature_c[k][0], rh0 = result.series.relative_humidity_pct[k][0];
  return (
    <div className="flex flex-wrap gap-x-7 gap-y-2 items-end">
      <div><div className="label-caps opacity-55">Local time</div><div className="font-mono text-sm">{result.weather?.times_local_sim[k]?.replace("T", " ")}</div></div>
      <div><div className="label-caps opacity-55 flex gap-1 items-center">Temp / RH <SourceTag kind="REAL DATA" /></div><div className="font-mono text-sm">{t0.toFixed(1)} °C · {rh0.toFixed(0)} %</div></div>
      <div><div className="label-caps opacity-55 flex gap-1 items-center">Mean fog <SourceTag kind="MODELLED" /></div><div className="font-mono text-sm">{(fog / n).toFixed(3)}</div></div>
      <div><div className="label-caps opacity-55 flex gap-1 items-center">Lowest visibility <SourceTag kind="MODELLED" /><Tip text={TIPS.visibility} /></div><div className="font-mono text-sm">{fmtVis(vmin)}</div></div>
      <div><div className="label-caps opacity-55">Segments ≥ High</div><div className="font-mono text-sm">{high} / {n}</div></div>
    </div>
  );
}

export default function RealWorldWorkspace() {
  const [params, setParams] = useSearchParams();
  const simId = params.get("sim");
  // ---------------------------------------------------------------- location
  const [q, setQ] = useState(params.get("q") ?? "");
  const [searching, setSearching] = useState(false);
  const [searchErr, setSearchErr] = useState<unknown>(null);
  const [results, setResults] = useState<{ items: GeoSearchResult[]; source: string; note?: string } | null>(null);
  const [location, setLocation] = useState<GeoSearchResult | null>(null);
  const [focus, setFocus] = useState<{ lat: number; lon: number; zoom?: number; nonce: number } | null>(null);
  // ---------------------------------------------------------------- region
  const [method, setMethod] = useState<"circle" | "rectangle" | "polygon">("circle");
  const [radiusM, setRadiusM] = useState(2000);
  const [mapDraft, setMapDraft] = useState<RegionDef | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [clearNonce, setClearNonce] = useState(0);
  const [region, setRegion] = useState<RegionSummary | null>(null);
  const [regionErr, setRegionErr] = useState<unknown>(null);
  // ---------------------------------------------------------------- roads / weather
  const [classes, setClasses] = useState<string[]>(DEFAULT_CLASSES);
  const [roads, setRoads] = useState<RoadNetworkResponse | null>(null);
  const [roadsBusy, setRoadsBusy] = useState(false);
  const [roadsErr, setRoadsErr] = useState<unknown>(null);
  const [wMode, setWMode] = useState<"forecast" | "historical">(params.get("wmode") === "historical" ? "historical" : "forecast");
  const [histDate, setHistDate] = useState(params.get("date") ?? isoDaysAgo(7));
  const [startHour, setStartHour] = useState(0);
  const [weather, setWeather] = useState<WeatherDatasetResponse | null>(null);
  const [weatherBusy, setWeatherBusy] = useState(false);
  const [weatherErr, setWeatherErr] = useState<unknown>(null);
  // ---------------------------------------------------------------- run
  const [run, setRun] = useState({ duration_h: 12, time_step_min: 10, resource_budget: 40, optimizer: "both" as OptimizerChoice });
  const [model, setModel] = useState({ rh_threshold_pct: 85, formation_strength: 0.6, dissipation_rate: 0.15, advection_coupling: 0.1, elevation_adjustment: true });
  const [showModel, setShowModel] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [submitErr, setSubmitErr] = useState<unknown>(null);
  const [view, setView] = useState<"map" | "3d" | "split">("map");
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [overlay, setOverlay] = useState<"milp" | "greedy" | "off">("milp");

  useEffect(() => { setWeather(null); }, [run.duration_h, histDate, startHour, region?.region_id]);
  const res = useResults(simId);
  const result = res.data?.result?.mode === "real" ? res.data.result : null;
  const setSteps = usePlayback((s) => s.setSteps);
  const select = usePlayback((s) => s.select);
  useEffect(() => { if (result) { setSteps(result.times_h.length); select(null, false); } }, [result, setSteps, select]);
  const { sim: polled, error: pollErr } = usePoll(pending, (s) => {
    if (s.status === "COMPLETED") { toast.success("Real-world simulation completed"); setParams({ mode: "real", sim: s.id }); }
    else toast.error(`Simulation ${s.status.toLowerCase()}: ${s.error ?? "no details"}`);
    setPending(null);
  });
  const opt = useMemo(() => {
    if (!res.data || overlay === "off") return null;
    const r = res.data.optimization.runs[overlay];
    return r?.assignments ? r : null;
  }, [res.data, overlay]);

  // effective region definition
  const draft: RegionDef | null = useMemo(() => {
    if (mapDraft) return { ...mapDraft, ...(mapDraft.kind === "circle" ? { radius_m: radiusM } : {}), label: location?.name ?? null };
    if (method === "circle" && location) return { kind: "circle", center: [location.lat, location.lon], radius_m: radiusM, label: location.name };
    return null;
  }, [mapDraft, method, location, radiusM]);
  useEffect(() => { setRegion(null); setRoads(null); setRegionErr(null); setRoadsErr(null); }, [draft?.kind, JSON.stringify(draft?.center), draft?.radius_m, JSON.stringify(draft?.bbox), JSON.stringify(draft?.polygon)]);

  const search = async (e: FormEvent) => {
    e.preventDefault();
    if (q.trim().length < 2) return;
    setSearching(true); setSearchErr(null);
    try {
      const r = await api.geo.search(q.trim());
      setResults({ items: r.results, source: r.source, note: r.fallback_reason });
    } catch (err) { setSearchErr(err); } finally { setSearching(false); }
  };
  const choose = (r: GeoSearchResult) => {
    setLocation(r);
    setMapDraft(null);
    setClearNonce((n) => n + 1);
    setFocus({ lat: r.lat, lon: r.lon, zoom: 13, nonce: Date.now() });
    setWeather(null);
  };
  const confirmRegion = async () => {
    if (!draft) return;
    setRegionErr(null);
    try { setRegion(await api.geo.region(draft)); } catch (e) { setRegionErr(e); }
  };
  const loadRoads = async (refresh = false) => {
    if (!region) return;
    setRoadsBusy(true); setRoadsErr(null);
    try { const r = await api.geo.roads(region.region_id, classes, refresh); setRoads(r); toast.success(`${r.network.stats.segments} real road segments loaded`); }
    catch (e) { setRoadsErr(e); setRoads(null); } finally { setRoadsBusy(false); }
  };
  const loadWeather = async () => {
    const c = region?.centroid ?? (location ? [location.lat, location.lon] : null);
    if (!c) return;
    setWeatherBusy(true); setWeatherErr(null);
    try {
      // with a confirmed region, fetch exactly what the run will use, so the run reuses this cached response
      const body = runBody();
      if (body) setWeather(await api.realWorld.weatherPreview(body));
      else if (wMode === "forecast") setWeather(await api.weather.forecast(c[0], c[1], Math.min(72, run.duration_h + 3)));
      else {
        const end = new Date(new Date(histDate).getTime() + (startHour + run.duration_h + 1) * 3600e3).toISOString().slice(0, 10);
        setWeather(await api.weather.historical(c[0], c[1], histDate, end));
      }
    } catch (e) { setWeatherErr(e); setWeather(null); } finally { setWeatherBusy(false); }
  };
  const runBody = () => region && ({
    region: { ...region.definition, label: location?.name ?? region.label },
    location: location ? { name: location.name, display_name: location.display_name, lat: location.lat, lon: location.lon, country: location.country, region: location.region, source: location.source } : {},
    road_classes: classes, weather_mode: wMode, ...(wMode === "historical" ? { start_date: histDate, start_hour: startHour } : {}),
    ...run, model,
  });
  const start = async () => {
    const body = runBody();
    if (!draft || !body || !roads) return;
    setSubmitErr(null);
    try {
      const s = await api.realWorld.submit(body);
      setPending(s.id);
      toast.info("Real-world simulation queued");
    } catch (e) { setSubmitErr(e); }
  };
  const status = pending ? polled?.status ?? "QUEUED" : res.loading ? "LOADING" : result ? "COMPLETED" : "IDLE";
  const previewSegs = useMemo(() => roads?.network.segments.map((s) => ({ segment_id: s.segment_id, coords: s.coords })) ?? null, [roads]);
  const ring = result?.geo?.region.ring ?? region?.ring ?? null;
  const drawCfg = { mode: (drawing ? method : "none") as DrawMode, radiusM, clearNonce, onChange: (r: RegionDef | null) => setMapDraft(r) };
  const loc = result?.geo?.location;

  return (
    <div className="-mx-5 md:-mx-8 -my-7 flex lg:h-[calc(100vh-4rem)] flex-col lg:flex-row">
      {/* ------------------------------------------------ left controls */}
      {leftOpen && (
        <aside className="lg:w-[330px] shrink-0 border-r border-ink/10 overflow-y-auto p-5 space-y-4 bg-paper">
          <div className="flex items-start justify-between">
            <div><div className="label-caps opacity-55 flex items-center gap-1.5">Real-world mode <SourceTag kind="REAL DATA" /></div><h1 className="font-display text-2xl mt-1">Pick a place</h1></div>
            <button onClick={() => setLeftOpen(false)} aria-label="Collapse controls" className="opacity-60 hover:opacity-100"><ChevronLeft className="size-5" /></button>
          </div>

          <Step n={1} title="Location" done={!!location}>
            <form onSubmit={search} className="flex gap-2">
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="City, town, road, landmark…" aria-label="Search location" />
              <Button type="submit" busy={searching} aria-label="Search"><Search className="size-4" /></Button>
            </form>
            <p className="text-[11px] opacity-55 mt-1">Search runs when you press Enter (OpenStreetMap Nominatim usage policy: no autocomplete, max 1 request/s).</p>
            {searchErr !== null && <div className="mt-2"><ErrorBox error={searchErr} /></div>}
            {results && (
              <div className="mt-2 border border-ink/10 rounded-[3px] max-h-56 overflow-y-auto">
                {results.note && <div className="text-[11px] p-2 border-b border-ink/10 bg-brass/10">Fallback geocoder in use: {results.note}</div>}
                {results.items.length === 0 && <div className="p-3 text-sm opacity-60">No matches.</div>}
                {results.items.map((r, i) => (
                  <button key={i} onClick={() => choose(r)} className={`w-full text-left p-2 border-b border-ink/5 hover:bg-ink/5 ${location === r ? "bg-burnt/10" : ""}`}>
                    <div className="text-sm font-medium">{r.name}</div>
                    <div className="text-[11px] opacity-65 truncate">{r.display_name}</div>
                    <div className="font-mono text-[10.5px] opacity-60">{r.lat.toFixed(5)}, {r.lon.toFixed(5)} · {[r.region, r.country].filter(Boolean).join(", ")} · {r.type}</div>
                  </button>
                ))}
                <div className="text-[10px] opacity-55 p-1.5">{results.source === "nominatim" ? "© OpenStreetMap contributors (Nominatim)" : "GeoNames via Open-Meteo geocoding"}</div>
              </div>
            )}
          </Step>

          <Step n={2} title="Region" done={!!region}>
            <Segmented label="Region method" value={method} onChange={(m) => { setMethod(m); setMapDraft(null); setClearNonce((n) => n + 1); setDrawing(m !== "circle"); }}
              options={[{ value: "circle", label: "Radius" }, { value: "rectangle", label: "Rectangle" }, { value: "polygon", label: "Polygon" }]} />
            {method === "circle" && (
              <div className="mt-3">
                <div className="flex justify-between text-xs"><span className="label-caps opacity-60">Radius</span><span className="font-mono">{(radiusM / 1000).toFixed(1)} km</span></div>
                <input type="range" min={300} max={10000} step={100} value={radiusM} onChange={(e) => setRadiusM(Number(e.target.value))} className="w-full" aria-label="Radius" />
                <div className="flex gap-1.5 mt-1">{[[2000, "S · 2 km"], [5000, "M · 5 km"], [10000, "L · 10 km"]].map(([v, l]) => (
                  <button key={v} onClick={() => setRadiusM(v as number)} className={`text-[11px] font-mono border rounded-[2px] px-1.5 py-0.5 ${radiusM === v ? "border-burnt" : "border-ink/20"}`}>{l}</button>))}</div>
                <label className="flex items-center gap-2 text-xs mt-2"><input type="checkbox" checked={drawing} onChange={(e) => setDrawing(e.target.checked)} />Place the centre by clicking the map</label>
              </div>
            )}
            {method !== "circle" && <p className="text-xs opacity-65 mt-2">Draw on the Google Map ({method === "rectangle" ? "two corners" : "three or more points"}). Requires the map to be available.</p>}
            {draft && <div className="font-mono text-[11px] opacity-70 mt-2">{draft.kind === "circle" ? `centre ${draft.center![0].toFixed(4)}, ${draft.center![1].toFixed(4)}` : draft.kind === "rectangle" ? `bbox ${draft.bbox!.map((x) => x.toFixed(4)).join(", ")}` : `${draft.polygon!.length} vertices`}</div>}
            <Button className="w-full mt-2" variant="secondary" disabled={!draft} onClick={confirmRegion}><MapPin className="size-4" />Confirm region</Button>
            {regionErr !== null && <div className="mt-2"><ErrorBox error={regionErr} /></div>}
            {region && (
              <div className="mt-2 text-xs font-mono space-y-0.5">
                <div>area {region.area_km2.toFixed(2)} km² (max {region.max_area_km2}) · extent {(region.extent_m / 1000).toFixed(1)} km</div>
                <div>centroid {region.centroid[0].toFixed(5)}, {region.centroid[1].toFixed(5)}</div>
                {region.warnings?.map((w) => <div key={w} className="text-brass">{w}</div>)}
              </div>
            )}
          </Step>

          <Step n={3} title="Real road network" done={!!roads}>
            <div className="grid grid-cols-2 gap-x-2 gap-y-1">
              {CLASS_OPTIONS.map((c) => (
                <label key={c.key} className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={classes.includes(c.key)}
                  onChange={(e) => setClasses((cl) => (e.target.checked ? [...cl, c.key] : cl.filter((x) => x !== c.key)))} />{c.label}</label>
              ))}
            </div>
            <Button className="w-full mt-2" disabled={!region || !classes.length} busy={roadsBusy} onClick={() => loadRoads(false)}><Route className="size-4" />Load roads from OpenStreetMap</Button>
            {roadsErr !== null && <div className="mt-2"><ErrorBox error={roadsErr} retry={() => loadRoads(false)} /></div>}
            {roads && (
              <div className="mt-2 text-xs space-y-0.5">
                <div className="font-mono">{roads.network.stats.segments} segments · {roads.network.stats.total_length_km} km · {roads.network.stats.intersections} intersections · {roads.network.stats.connected_components} component(s)</div>
                <div className="font-mono opacity-70">named {roads.network.stats.named_segments}/{roads.network.stats.segments} · speed tags {roads.network.stats.with_maxspeed} · surface tags {roads.network.stats.with_surface}</div>
                <div className="opacity-70">© OpenStreetMap contributors · OSM data {roads.retrieval.osm_base ? fmtDate(roads.retrieval.osm_base) : "—"} · {roads.retrieval.cache?.hit ? `cached ${Math.round((roads.retrieval.cache.age_s ?? 0) / 60)} min ago` : "fetched now"}</div>
                {roads.warnings.map((w) => <div key={w} className="text-brass">{w}</div>)}
                <button className="underline opacity-70" onClick={() => loadRoads(true)}>Re-download</button>
              </div>
            )}
          </Step>

          <Step n={4} title="Weather" done={!!weather}>
            <Segmented label="Weather mode" value={wMode} onChange={(m) => { setWMode(m); setWeather(null); }}
              options={[{ value: "forecast", label: "Now + forecast" }, { value: "historical", label: "Historical replay" }]} />
            {wMode === "historical" && (
              <div className="grid grid-cols-2 gap-2 mt-2">
                <Field label="Date"><Input type="date" value={histDate} max={isoDaysAgo(2)} min="1950-01-01" onChange={(e) => setHistDate(e.target.value)} /></Field>
                <Field label="Start hour (local)"><Select value={startHour} onChange={(e) => setStartHour(Number(e.target.value))}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}</Select></Field>
              </div>
            )}
            <Button className="w-full mt-2" variant="secondary" disabled={!region && !location} busy={weatherBusy} onClick={loadWeather}><CloudSun className="size-4" />Load weather from Open-Meteo</Button>
            {weatherErr !== null && <div className="mt-2"><ErrorBox error={weatherErr} retry={loadWeather} /></div>}
            {weather && <div className="mt-1 text-xs font-mono opacity-75">{weather.times_local.length} hourly values · retrieved {fmtDate(weather.provenance.retrieved_at)}</div>}
          </Step>

          <Step n={5} title="Run">
            <div className="grid grid-cols-2 gap-2">
              <Field label="Duration (h)"><Input type="number" min={1} max={48} value={run.duration_h} onChange={(e) => setRun({ ...run, duration_h: Number(e.target.value) })} /></Field>
              <Field label="Step (min)"><Input type="number" min={5} max={60} value={run.time_step_min} onChange={(e) => setRun({ ...run, time_step_min: Number(e.target.value) })} /></Field>
              <Field label="Budget" tip="Resource units over the run: signage 1/h, speed reduction 2/h, patrol 4/h."><Input type="number" min={0} value={run.resource_budget} onChange={(e) => setRun({ ...run, resource_budget: Number(e.target.value) })} /></Field>
              <Field label="Optimizer"><Select value={run.optimizer} onChange={(e) => setRun({ ...run, optimizer: e.target.value as OptimizerChoice })}><option value="both">Greedy + MILP</option><option value="milp">MILP</option><option value="greedy">Greedy</option><option value="none">None</option></Select></Field>
            </div>
            <button className="text-xs underline mt-2" onClick={() => setShowModel(!showModel)}>{showModel ? "Hide" : "Show"} fog model parameters</button>
            {showModel && (
              <div className="grid grid-cols-2 gap-2 mt-2">
                <Field label="RH₀ threshold %"><Input type="number" step={0.5} value={model.rh_threshold_pct} onChange={(e) => setModel({ ...model, rh_threshold_pct: Number(e.target.value) })} /></Field>
                <Field label="Formation a /h"><Input type="number" step={0.05} value={model.formation_strength} onChange={(e) => setModel({ ...model, formation_strength: Number(e.target.value) })} /></Field>
                <Field label="Dissipation λ /h"><Input type="number" step={0.01} value={model.dissipation_rate} onChange={(e) => setModel({ ...model, dissipation_rate: Number(e.target.value) })} /></Field>
                <Field label="Advection coupling"><Input type="number" step={0.01} value={model.advection_coupling} onChange={(e) => setModel({ ...model, advection_coupling: Number(e.target.value) })} /></Field>
                <label className="col-span-2 flex items-center gap-2 text-xs"><input type="checkbox" checked={model.elevation_adjustment} onChange={(e) => setModel({ ...model, elevation_adjustment: e.target.checked })} />Elevation adjustment of temperature/dew point (modelled)</label>
              </div>
            )}
            <Button variant="signal" className="w-full mt-3" disabled={!roads || !weather} busy={!!pending} onClick={start}><Play className="size-4" />Run real-world simulation</Button>
            {(!roads || !weather) && <p className="text-[11px] opacity-60 mt-1">Load roads and weather first so you can check the inputs.</p>}
            {submitErr !== null && <div className="mt-2"><ErrorBox error={submitErr} /></div>}
            {pollErr !== null && <div className="mt-2"><ErrorBox error={pollErr} /></div>}
            <div className="flex items-center justify-between text-xs mt-3"><span className="label-caps opacity-55">Job</span>
              {status === "IDLE" ? <span className="font-mono opacity-50">idle</span> : status === "LOADING" ? <span className="font-mono">loading…</span> : <StatusPill status={status} />}</div>
            {pending && <div className="flex items-center gap-2 text-xs opacity-70 mt-1"><Loader2 className="size-3.5 animate-spin" />{polled?.status === "RUNNING" ? "Fetching inputs → fog → risk → optimiser" : "Waiting for the worker"}</div>}
            {res.data && result && (
              <div className="text-xs mt-2 space-y-1">
                <div className="font-mono opacity-60 break-all">{res.data.simulation.id}</div>
                <Segmented label="Intervention overlay" value={overlay} onChange={setOverlay} options={[{ value: "milp", label: "MILP" }, { value: "greedy", label: "Greedy" }, { value: "off", label: "Off" }]} />
                <div className="flex gap-3 pt-1"><Link className="underline" to={`/user/hazards?sim=${simId}`}>Hazards</Link><Link className="underline" to={`/user/optimization?sim=${simId}`}>Optimization</Link><Link className="underline" to={`/user/reports?sim=${simId}`}>Reports</Link></div>
              </div>
            )}
          </Step>
        </aside>
      )}

      {/* ------------------------------------------------ centre */}
      <section className="flex-1 min-w-0 flex flex-col min-h-[560px] bg-forest text-ivory">
        <div className="flex items-center justify-between px-3 py-2 border-b border-ivory/10 gap-2">
          <div className="flex items-center gap-2">
            {!leftOpen && <button onClick={() => setLeftOpen(true)} aria-label="Show controls" className="opacity-80"><ChevronRight className="size-5" /></button>}
            <Segmented label="View" value={view} onChange={setView} options={[{ value: "map", label: "2D map" }, { value: "3d", label: "3D twin" }, { value: "split", label: "Split" }]} />
          </div>
          <div className="text-[11px] font-mono text-ivory/70 truncate">
            {result ? <>{result.weather?.provenance.mode === "historical" ? "HISTORICAL WEATHER REPLAY — MODELLED ROAD IMPACT" : "PROVIDER FORECAST → VISIBILITYSIM MODEL PREDICTION"} · {loc?.name ?? result.geo?.region.label}</> : location ? `${location.name} · ${location.lat.toFixed(4)}, ${location.lon.toFixed(4)}` : "Search for a location to begin"}
          </div>
          {!rightOpen && <button onClick={() => setRightOpen(true)} aria-label="Show inspector" className="opacity-80"><ChevronLeft className="size-5" /></button>}
        </div>
        <div className={`relative flex-1 min-h-[420px] ${view === "split" ? "grid grid-cols-2" : ""}`}>
          {(view === "map" || view === "split") && (
            <div className="relative h-full min-h-[420px]">
              <Suspense fallback={null}>
                <GeoMap className="absolute inset-0 h-full w-full" focus={focus} marker={location ? { lat: location.lat, lon: location.lon, label: location.name } : null}
                  regionRing={ring} draw={result ? undefined : drawCfg} preview={result ? null : previewSegs} result={result} optimization={opt} />
              </Suspense>
            </div>
          )}
          {(view === "3d" || view === "split") && (
            <div className="relative h-full min-h-[420px] border-l border-ivory/10">
              {result ? (
                <div className="absolute inset-0"><Suspense fallback={null}><RoadScene result={result} optimization={opt} className="h-full w-full" variant={view === "split" ? "compact" : "workspace"} /></Suspense></div>
              ) : <div className="absolute inset-0 grid place-items-center text-center p-6 text-sm text-ivory/60 carto-grid-dark">The 3D digital twin is built from the real road graph once a simulation has run.</div>}
            </div>
          )}
          {pending && <div className="absolute inset-x-0 top-0 h-0.5 bg-burnt animate-pulse" />}
        </div>
        <div className="border-t border-ivory/10 px-4 py-3 space-y-3">
          <Timeline times={result?.times_h ?? [0]} disabled={!result} />
          {result && <Telemetry result={result} />}
        </div>
      </section>

      {/* ------------------------------------------------ right inspector */}
      {rightOpen && (
        <aside className="lg:w-[340px] shrink-0 border-l border-ink/10 overflow-y-auto bg-paper">
          <div className="flex justify-end p-2 pb-0"><button onClick={() => setRightOpen(false)} aria-label="Collapse inspector" className="opacity-60 hover:opacity-100"><ChevronRight className="size-5" /></button></div>
          {result ? (
            <>
              <RealSegmentInspector result={result} opt={opt} />
              <details className="px-4 pb-4"><summary className="cursor-pointer label-caps opacity-70">Weather inputs used</summary>
                <div className="mt-3"><WeatherPanel data={result.weather!} /></div>
                <div className="text-[11px] mt-3 space-y-1">{result.assumptions?.map((a) => <div key={a} className="border-l-2 border-burnt/50 pl-2">{a}</div>)}</div>
              </details>
            </>
          ) : weather ? <div className="p-4"><WeatherPanel data={weather} title={`Weather — ${location?.name ?? "selected region"}`} /></div>
            : <div className="p-5 text-sm opacity-65">Weather and segment details appear here. Every value is labelled as real provider data or as a VisibilitySim model output.</div>}
        </aside>
      )}
    </div>
  );
}
