import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle, ArrowRight, Box, Check, CheckCircle2, ChevronDown, Clock, Droplets, ExternalLink, FileDown, Gauge, Info, Lightbulb,
  Map as MapIcon, RefreshCw, Ruler, Save, Snowflake, Thermometer, Wind, X, Mountain } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useAsync } from "../../hooks/useAsync";
import { api, downloadExport } from "../../services/api";
import { toast, usePlayback } from "../../store";
import type { Level, RouteAnalysis, RouteOption, RouteSegment } from "../../types/api";
import { ErrorBox, Loading } from "../common/ui";
import { DataTag } from "../user/simple";
import Timeline from "../timeline/Timeline";
import RouteMap, { LEVEL_COLOR, type ColourMode } from "./RouteMap";

const TerrainMap3D = lazy(() => import("./TerrainMap3D"));
const RoadScene = lazy(() => import("../scene3d/RoadScene"));

export const LEVEL_TEXT: Record<Level, string> = { low: "Lower estimated winter risk", moderate: "Moderate estimated winter risk", high: "High estimated winter risk", critical: "Critical estimated winter risk" };
const ICONS: Record<string, typeof Gauge> = { gauge: Gauge, ruler: Ruler, lightbulb: Lightbulb, snowflake: Snowflake, droplets: Droplets, wind: Wind, clock: Clock, check: CheckCircle2, refresh: RefreshCw };

export function hm(s: number) {
  const m = Math.round(s / 60);
  const h = Math.floor(m / 60);
  return h ? `${h} h ${String(m % 60).padStart(2, "0")} min` : `${m} min`;
}
const km = (m: number) => `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`;
const vis = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)} km` : `${Math.round(v / 10) * 10} m`);
const t5 = (iso: string) => iso.slice(11, 16);

function googleMapsUrl(a: RouteAnalysis, r: RouteOption) {
  const c = r.coords;
  const n = 6;
  const wps = Array.from({ length: n }, (_, i) => c[Math.round(((i + 1) * (c.length - 1)) / (n + 1))]).map(([x, y]) => `${x.toFixed(5)},${y.toFixed(5)}`);
  const q = new URLSearchParams({ api: "1", origin: `${a.origin.lat},${a.origin.lon}`, destination: `${a.destination.lat},${a.destination.lon}`, travelmode: "driving", waypoints: wps.join("|") });
  return `https://www.google.com/maps/dir/?${q.toString()}`;
}

function RouteCard({ r, a, active, onClick }: { r: RouteOption; a: RouteAnalysis; active: boolean; onClick: () => void }) {
  const rec = r.index === a.recommended;
  const lvl = r.overall_level;
  return (
    <button onClick={onClick} aria-pressed={active}
      className={`w-full text-left rounded-[14px] p-4 border-2 transition-all ${active ? "border-turquoise bg-white shadow-lg" : "border-transparent bg-white/80 hover:bg-white"} ${rec ? "ring-1 ring-turquoise/40" : ""}`}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-display text-lg">{r.name}</span>
            {rec && <span className="text-[11.5px] font-bold bg-turquoise text-forest rounded-full px-2 py-0.5">Recommended</span>}
            {r.rank && !rec && <span className="text-[10.5px] text-ink/50">#{r.rank}</span>}
          </div>
          {r.summary_names && r.summary_names.length > 0 && <div className="text-xs text-ink/55 mt-0.5">via {r.summary_names.join(", ")}</div>}
        </div>
        {lvl && <span className="size-3 rounded-full mt-2 shrink-0" style={{ background: LEVEL_COLOR[lvl] }} />}
      </div>
      {r.evaluated && lvl ? (
        <>
          <div className="text-sm font-semibold mt-2" style={{ color: lvl === "low" ? "#1d8f55" : LEVEL_COLOR[lvl] }}>{LEVEL_TEXT[lvl]}</div>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 mt-2 text-sm">
            <div><dt className="text-[11px] text-ink/50">Distance</dt><dd className="font-medium">{km(r.distance_m)}</dd></div>
            <div><dt className="text-[11px] text-ink/50">Travel time</dt><dd className="font-medium">{hm(r.duration_s)}</dd></div>
            <div><dt className="text-[11px] text-ink/50">Winter risk score</dt><dd className="font-medium">{r.score?.toFixed(0)}</dd></div>
            <div><dt className="text-[11px] text-ink/50">High-risk sections</dt><dd className="font-medium">{r.metrics!.high_km > 0 ? `${r.metrics!.high_km} km` : "None"}</dd></div>
            <div><dt className="text-[11px] text-ink/50">Critical-risk sections</dt><dd className="font-medium">{r.metrics!.critical_km > 0 ? `${r.metrics!.critical_km} km` : "None"}</dd></div>
            <div><dt className="text-[11px] text-ink/50">Lowest est. visibility</dt><dd className="font-medium">{vis(r.metrics!.min_visibility_m)}</dd></div>
          </dl>
          <div className="flex h-1.5 rounded-full overflow-hidden mt-3 bg-ink/10" aria-hidden>
            {(["low", "moderate", "high", "critical"] as Level[]).map((l) => r.metrics!.km_by_level[l] > 0 && <div key={l} style={{ width: `${(100 * r.metrics!.km_by_level[l] * 1000) / r.distance_m}%`, background: LEVEL_COLOR[l] }} />)}
          </div>
        </>
      ) : (
        <div className="text-sm text-coral mt-2 flex gap-1.5"><AlertTriangle className="size-4 shrink-0 mt-0.5" />Not evaluated: {r.unevaluated_reason}</div>
      )}
    </button>
  );
}

const unavailable = <span className="opacity-60">Unavailable</span>;
const num = (v: number | null | undefined, unit: string) => (v == null || Number.isNaN(v) ? unavailable : <>{v} {unit}</>);

function SegmentPanel({ s, onClose, weatherMode }: { s: RouteSegment; onClose: () => void; weatherMode: string }) {
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }}
      className="absolute left-3 right-3 bottom-3 sm:left-auto sm:w-[340px] z-[600] bg-white rounded-[16px] shadow-2xl p-4">
      <div className="flex justify-between gap-2">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-wider" style={{ color: LEVEL_COLOR[s.level] }}>{s.level} estimated risk</div>
          <div className="font-display text-lg leading-tight">{s.label ?? "Unnamed road"}</div>
          <div className="text-xs text-ink/55">km {s.start_km.toFixed(0)} · you reach it around {t5(s.eta_local)}</div>
        </div>
        <button onClick={onClose} aria-label="Close section details" className="text-ink/50 hover:text-ink"><X className="size-5" /></button>
      </div>
      <p className="mt-3 text-[15px] font-medium">{s.factor_text}.</p>
      <dl className="grid grid-cols-3 gap-2 mt-3 text-sm">
        <div className="bg-glacier/40 rounded-lg p-2"><dt className="text-[10.5px] text-ink/55">Est. visibility</dt><dd className="font-semibold">{vis(s.visibility_m)}</dd></div>
        <div className="bg-glacier/40 rounded-lg p-2"><dt className="text-[10.5px] text-ink/55">Modelled risk</dt><dd className="font-semibold">{s.risk.toFixed(0)}/100</dd></div>
        <div className="bg-glacier/40 rounded-lg p-2"><dt className="text-[10.5px] text-ink/55">Trend</dt><dd className="font-semibold">{{ rising: "Worsening", falling: "Improving", steady: "Steady" }[s.trend]}</dd></div>
      </dl>
      <div className="flex flex-wrap gap-x-4 gap-y-1 mt-3 text-sm text-ink/75">
        <span className="flex items-center gap-1" title="Temperature"><Thermometer className="size-4" />{num(s.temperature_c, "°C")}</span>
        <span className="flex items-center gap-1" title="Relative humidity"><Droplets className="size-4" />{num(s.humidity_pct, "%")}</span>
        <span className="flex items-center gap-1" title="Wind speed"><Wind className="size-4" />{num(s.wind_ms, "m/s")}</span>
        {s.precip_mm_h != null && s.precip_mm_h > 0 && <span>rain {s.precip_mm_h} mm/h</span>}
        {s.snowfall_cm_h != null && s.snowfall_cm_h > 0 && <span>snow {s.snowfall_cm_h} cm/h</span>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 mt-3 text-[11.5px] text-ink/60">
        <DataTag kind={weatherMode === "historical" ? "history" : "forecast"} /><span>weather, Open-Meteo point {s.weather_point_km} km away</span>
        <DataTag kind="estimate" /><span>visibility and risk</span>
        <DataTag kind="actual" /><span>road name and route</span>
      </div>
    </motion.div>
  );
}

export default function RouteResults({ simId, onSaveTrip, onNew }: { simId: string; onSaveTrip?: (a: RouteAnalysis) => void; onNew?: () => void }) {
  const d = useAsync(() => api.routes.get(simId), [simId]);
  const a = d.data;
  const [sel, setSel] = useState<number | null>(null);
  const [seg, setSeg] = useState<RouteSegment | null>(null);
  const [focus, setFocus] = useState<{ coords: [number, number][]; nonce: number } | null>(null);
  const [view, setView] = useState<"map" | "terrain" | "3d">("map");
  const [colour, setColour] = useState<ColourMode>("risk");
  const [why, setWhy] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { if (a) setSel(a.recommended); }, [a]);
  const route = useMemo(() => a?.routes.find((r) => r.index === sel) ?? null, [a, sel]);
  const full = useAsync(() => (view === "3d" && route?.evaluated ? api.routes.full(simId, route.index) : Promise.resolve(null)), [view, simId, route?.index]);
  const setSteps = usePlayback((s) => s.setSteps);
  useEffect(() => { if (full.data) setSteps(full.data.result.times_h.length); }, [full.data, setSteps]);
  useEffect(() => { setSeg(null); }, [sel]);

  if (d.error) return <ErrorBox error={d.error} retry={d.reload} />;
  if (!a || !route) return <Loading label="Loading your routes" />;
  const ordered = [...a.routes].sort((x, y) => (x.rank ?? 99) - (y.rank ?? 99));
  const rec = a.routes.find((r) => r.index === a.recommended)!;
  const dl = async (f: string, label: string) => {
    setBusy(f);
    try { await downloadExport(simId, f); toast.success(`${label} downloaded`); } catch (e) { toast.error(e instanceof Error ? e.message : "Download failed"); } finally { setBusy(null); }
  };

  return (
    <div className="space-y-5">
      {/* ------------------------------------------------ headline */}
      <motion.section initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="rounded-[20px] bg-night text-white p-5 md:p-7 relative overflow-hidden">
        <div className="relative flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="text-mint text-sm flex items-center gap-2"><CheckCircle2 className="size-4" />Your route analysis is ready</div>
            <h1 className="font-display text-2xl md:text-3xl mt-1 flex flex-wrap items-center gap-x-3">{a.origin.name}<ArrowRight className="size-6 text-sunrise" />{a.destination.name}</h1>
            <p className="text-white/70 text-sm mt-1">Departure {a.departure_local.replace("T", " ")} · {a.weather_mode === "historical" ? "past weather replay" : "weather forecast"} · {a.routing.alternatives_returned} route{a.routing.alternatives_returned > 1 ? "s" : ""} from {a.routing.provider_name}</p>
          </div>
          <div className="rounded-[14px] bg-white/10 border border-white/15 px-4 py-3 max-w-sm">
            <div className="text-[11px] uppercase tracking-wider text-white/60">Recommended</div>
            <div className="font-display text-xl">{rec.name} · {km(rec.distance_m)} · {hm(rec.duration_s)}</div>
            <div className="text-sm" style={{ color: rec.overall_level === "low" ? "#bfddf7" : LEVEL_COLOR[rec.overall_level!] }}>{LEVEL_TEXT[rec.overall_level!]}</div>
          </div>
        </div>
        <p className="relative mt-4 text-[15px] text-white/90 max-w-4xl">{a.explanation}</p>
        {a.single_route_note && <p className="relative mt-2 text-sm text-sunrise">{a.single_route_note}</p>}
        {a.notes.map((n) => <p key={n} className="relative mt-1 text-sm text-white/70">{n}</p>)}
      </motion.section>

      {/* ------------------------------------------------ map + comparison */}
      <section className="grid lg:grid-cols-[340px_1fr] gap-4">
        <div className="space-y-3 order-2 lg:order-1">
          <h2 className="font-display text-[20px] px-1">Compare routes</h2>
          {ordered.map((r) => <RouteCard key={r.index} r={r} a={a} active={r.index === sel} onClick={() => { setSel(r.index); setFocus({ coords: r.coords, nonce: Date.now() }); }} />)}
          <p className="text-[11px] text-ink/50 px-1">Distance and time come from the routing service. Winter risk is VisibilitySim's model estimate for the time you reach each section.</p>
        </div>
        <div className="order-1 lg:order-2 rounded-[20px] overflow-hidden border border-ink/10 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-ink/10">
            <div className="flex bg-glacier/50 rounded-full p-1" role="tablist">
              <button role="tab" aria-selected={view === "map"} onClick={() => setView("map")} className={`h-8 px-3 rounded-full text-sm flex items-center gap-1.5 ${view === "map" ? "bg-forest text-white" : ""}`}><MapIcon className="size-4" />Map</button>
              <button role="tab" aria-selected={view === "terrain"} onClick={() => setView("terrain")} className={`h-8 px-3 rounded-full text-sm flex items-center gap-1.5 ${view === "terrain" ? "bg-forest text-white" : ""}`}><Mountain className="size-4" />3D map</button>
              <button role="tab" aria-selected={view === "3d"} onClick={() => setView("3d")} disabled={!route.evaluated} className={`h-8 px-3 rounded-full text-sm flex items-center gap-1.5 ${view === "3d" ? "bg-forest text-white" : ""} disabled:opacity-40`}><Box className="size-4" />Fog simulation</button>
            </div>
            {view === "map" && (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-ink/55">Colour by</span>
                <select aria-label="Colour route by" value={colour} onChange={(e) => setColour(e.target.value as ColourMode)} className="h-8 rounded-full border border-ink/15 px-2 bg-white">
                  <option value="risk">Winter risk</option><option value="visibility">Estimated visibility</option>
                </select>
              </div>
            )}
          </div>
          <div className="relative h-[460px] md:h-[600px]">
            {view === "map" ? (
              <>
                <RouteMap className="absolute inset-0" routes={a.routes} selected={sel} recommended={a.recommended} onSelectRoute={setSel}
                  selectedSegment={seg?.id ?? null} onSelectSegment={setSeg} focus={focus} origin={a.origin} destination={a.destination} colour={colour} />
                <div className="absolute top-3 left-14 z-[500] bg-white/95 text-[#102747] rounded-[10px] shadow-md px-3 py-2 text-[12px] space-y-1 pointer-events-none">
                  {(["low", "moderate", "high", "critical"] as Level[]).map((l) => <div key={l} className="flex items-center gap-2"><span className="w-5 h-1.5 rounded" style={{ background: LEVEL_COLOR[l] }} />{colour === "risk" ? { low: "Lower risk", moderate: "Moderate", high: "High", critical: "Critical" }[l] : { low: "≥ 1 km", moderate: "500 m – 1 km", high: "200 – 500 m", critical: "< 200 m" }[l]}</div>)}
                  <div className="flex items-center gap-2 text-ink/55"><span className="w-5 h-1.5 rounded bg-[#7f9cc4]" />Other routes (tap to select)</div>
                </div>
                <AnimatePresence>{seg && <SegmentPanel s={seg} weatherMode={a.weather_mode} onClose={() => setSeg(null)} />}</AnimatePresence>
              </>
            ) : view === "terrain" ? (
              <>
                <Suspense fallback={<Loading label="Loading the 3D map" />}>
                  <TerrainMap3D className="absolute inset-0" routes={a.routes} selected={sel ?? a.recommended} recommended={a.recommended}
                    origin={a.origin} destination={a.destination} onSelectSegment={setSeg} onSelectRoute={setSel} />
                </Suspense>
                <AnimatePresence>{seg && <SegmentPanel s={seg} weatherMode={a.weather_mode} onClose={() => setSeg(null)} />}</AnimatePresence>
              </>
            ) : full.loading || !full.data ? <Loading label="Building the fog simulation" /> : (
              <div className="absolute inset-0 bg-forest"><Suspense fallback={null}><RoadScene result={full.data.result} className="h-full w-full" variant="compact" /></Suspense></div>
            )}
          </div>
          {view === "3d" && full.data && (
            <div className="bg-forest text-white px-4 py-3">
              <Timeline times={full.data.result.times_h} />
              <p className="text-[12px] text-white/70 mt-2">Fog simulation of {route.name}: the road from its real coordinates with the model's estimated fog and risk over time (a model view, not a map). Your departure is {a.departure_local.slice(11, 16)}. Use "3D map" for the real terrain.</p>
            </div>
          )}
        </div>
      </section>

      {/* ------------------------------------------------ what to do + sections to watch */}
      {route.evaluated && (
        <section className="grid lg:grid-cols-[1.1fr_0.9fr] gap-4">
          <div className="rounded-[20px] bg-white border border-ink/10 p-5">
            <h2 className="font-display text-xl">What should you do?</h2>
            <p className="text-xs text-ink/55">For {route.name}, based on the conditions estimated along it.</p>
            <ul className="mt-4 grid sm:grid-cols-3 gap-3">
              {route.advice!.map((x) => {
                const Icon = ICONS[x.icon] ?? Info;
                const open = why === x.key;
                return (
                  <li key={x.key} className="rounded-[14px] bg-glacier/35 p-3.5 flex flex-col">
                    <Icon className="size-6 text-turquoise" />
                    <div className="font-semibold mt-2">{x.title}</div>
                    <p className="text-sm text-ink/75 mt-0.5">{x.text}</p>
                    <button onClick={() => setWhy(open ? null : x.key)} aria-expanded={open} className="mt-2 text-xs text-ink/60 flex items-center gap-1 hover:text-ink self-start">
                      Why this matters<ChevronDown className={`size-3.5 transition-transform ${open ? "rotate-180" : ""}`} /></button>
                    {open && <p className="text-xs text-ink/70 mt-1">{x.why}</p>}
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="rounded-[20px] bg-white border border-ink/10 p-5">
            <h2 className="font-display text-xl">Sections to watch</h2>
            {route.windows!.length === 0 ? (
              <p className="mt-3 text-sm flex gap-2"><Check className="size-5 text-turquoise shrink-0" />No high-risk sections are estimated on {route.name} for your departure time.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {route.windows!.map((w, i) => (
                  <li key={i}>
                    <button onClick={() => { const segs = route.segments!.filter((s) => s.start_km >= w.from_km - 0.01 && s.start_km < w.to_km); setFocus({ coords: segs.flatMap((s) => s.coords), nonce: Date.now() }); setView("map"); if (segs[0]) setSeg(segs[0]); }}
                      className="w-full text-left rounded-[12px] border border-ink/10 p-3 hover:border-turquoise flex gap-3 items-start">
                      <span className="mt-1 size-2.5 rounded-full shrink-0" style={{ background: LEVEL_COLOR[w.worst] }} />
                      <span className="min-w-0">
                        <span className="block font-medium">km {w.from_km.toFixed(0)}–{w.to_km.toFixed(0)}{w.names.length ? ` · ${w.names.join(", ")}` : ""}</span>
                        <span className="block text-xs text-ink/60">around {t5(w.from_local)}–{t5(w.to_local)} · visibility down to {vis(w.min_visibility_m)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="grid grid-cols-3 gap-2 mt-4 text-center">
              <div className="rounded-xl bg-glacier/35 p-2"><div className="text-[10.5px] text-ink/55">Lowest visibility</div><div className="font-semibold">{vis(route.metrics!.min_visibility_m)}</div></div>
              <div className="rounded-xl bg-glacier/35 p-2"><div className="text-[10.5px] text-ink/55">Coldest</div><div className="font-semibold">{route.metrics!.min_temperature_c} °C</div></div>
              <div className="rounded-xl bg-glacier/35 p-2"><div className="text-[10.5px] text-ink/55">Strongest wind</div><div className="font-semibold">{route.metrics!.max_wind_ms} m/s</div></div>
            </div>
          </div>
        </section>
      )}

      {/* ------------------------------------------------ actions */}
      <section className="flex flex-wrap items-center gap-2">
        <a href={googleMapsUrl(a, route)} target="_blank" rel="noreferrer" className="h-11 px-4 rounded-full bg-forest text-white flex items-center gap-2 hover:bg-graphite">
          <ExternalLink className="size-4" />Start {route.name} in Google Maps</a>
        {onSaveTrip && <button onClick={() => onSaveTrip(a)} className="h-11 px-4 rounded-full border border-ink/20 bg-white flex items-center gap-2 hover:border-turquoise"><Save className="size-4" />Save trip</button>}
        <button onClick={() => dl("route_pdf", "Route report")} disabled={!!busy} className="h-11 px-4 rounded-full border border-ink/20 bg-white flex items-center gap-2 hover:border-turquoise"><FileDown className="size-4" />{busy === "route_pdf" ? "Preparing…" : "Report (PDF)"}</button>
        <button onClick={() => dl("route_csv", "Road sections (CSV)")} disabled={!!busy} className="h-11 px-3 rounded-full text-sm text-ink/70 hover:text-ink">CSV</button>
        <button onClick={() => dl("route_json", "Data (JSON)")} disabled={!!busy} className="h-11 px-3 rounded-full text-sm text-ink/70 hover:text-ink">JSON</button>
        {onNew && <button onClick={onNew} className="h-11 px-4 rounded-full text-sm ml-auto hover:bg-white">New search</button>}
      </section>
      <p className="text-[11.5px] text-ink/55 max-w-5xl">
        Google Maps may adjust the driving route between the waypoints it is given. "Lowest estimated winter-related risk among the evaluated available routes" is a model estimate from weather data, not a guarantee that a journey is safe. Always follow official traffic and weather advisories and road restrictions.
        Routes: {a.routing.licence ?? a.routing.provider_name}. Weather data by Open-Meteo.com ({a.weather_points} points along the routes).
      </p>
    </div>
  );
}
