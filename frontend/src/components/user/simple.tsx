/** Building blocks for the simple User Portal: plain wording, no IDs, no model jargon. */
import { CloudRain, CloudSun, Droplets, Loader2, MapPin, Search, Snowflake, Thermometer, Wind, X } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { create } from "zustand";
import { sampleAt } from "../scene3d/geometry";
import { api } from "../../services/api";
import { usePlayback } from "../../store";
import type { GeoSearchResult, Level, PlaceRef, PlainSummary, SimulationRecord, SimulationResult } from "../../types/api";
import { categorize } from "../../utils/risk";
import { ErrorBox } from "../common/ui";

// ------------------------------------------------------------------ wording + colours
export const LEVELS: Level[] = ["low", "moderate", "high", "critical"];
export const LEVEL_META: Record<Level, { label: string; short: string; color: string; text: string; ink: string }> = {
  low: { label: "Lower risk", short: "Lower", color: "#8fc3a5", ink: "#0b1b2e", text: "Conditions currently indicate relatively lower modelled visibility risk." },
  moderate: { label: "Moderate risk", short: "Moderate", color: "#d9b85c", ink: "#0b1b2e", text: "Be attentive and monitor changing conditions." },
  high: { label: "High risk", short: "High", color: "#c56d43", ink: "#ffffff", text: "Exercise additional caution and check the route before travelling." },
  critical: { label: "Critical risk", short: "Critical", color: "#d84d3e", ink: "#ffffff", text: "The model indicates severe visibility concerns: consider delaying or reconsidering travel and follow official road advisories." },
};
export const GUIDANCE: Record<Level, string> = {
  low: "Drive normally but stay alert. Winter conditions can change quickly.",
  moderate: "Keep a longer gap to the vehicle ahead and be ready to slow down if fog appears.",
  high: "Slow down, use low-beam headlights and fog lights, and avoid overtaking.",
  critical: "If you can, wait or choose another time. If you must drive, go slowly with low beams and follow official advisories.",
};

export function levelFromCategory(c: string): Level {
  return c.toLowerCase() as Level;
}

export function LevelBadge({ level, size = "md" }: { level: Level; size?: "sm" | "md" | "lg" }) {
  const m = LEVEL_META[level];
  const cls = size === "lg" ? "text-base px-3 py-1.5" : size === "sm" ? "text-[11px] px-1.5 py-0.5" : "text-xs px-2 py-1";
  return <span className={`inline-flex items-center gap-1.5 rounded-[3px] font-semibold tracking-wide uppercase ${cls}`} style={{ background: m.color, color: m.ink }}>{m.label}</span>;
}

export type DataKind = "actual" | "forecast" | "history" | "estimate" | "assumed" | "practice";
/** One vocabulary for data provenance everywhere: REAL DATA, FORECAST, HISTORICAL, MODELLED, ASSUMED, SYNTHETIC. */
export const DATA_KIND: Record<DataKind, { label: string; title: string; cls: string }> = {
  actual: { label: "Real data", title: "Retrieved from a data provider (e.g. OpenStreetMap, routing service, current weather)", cls: "bg-[#e3f6ee] text-[#17663f] border-[#a9dcc2]" },
  forecast: { label: "Forecast", title: "Weather forecast from Open-Meteo, not a roadside observation", cls: "bg-[#e5f3fb] text-[#185a80] border-[#a9d2ea]" },
  history: { label: "Historical", title: "Past weather record from the Open-Meteo archive", cls: "bg-[#efeaf8] text-[#4d3a78] border-[#cfc2ea]" },
  estimate: { label: "Modelled", title: "Calculated by VisibilitySim's fog, visibility and risk model", cls: "bg-[#fff1e6] text-[#9a4410] border-[#f5c9a6]" },
  assumed: { label: "Assumed", title: "A default value used because the provider did not supply it", cls: "bg-[#f1f3f5] text-[#4a5763] border-[#d3d9de]" },
  practice: { label: "Synthetic", title: "Generated practice scenario, not real-world data", cls: "bg-[#f1f3f5] text-[#4a5763] border-[#c9d0d6] border-dashed" },
};
export function DataTag({ kind }: { kind: DataKind }) {
  const k = DATA_KIND[kind];
  return <span title={k.title} className={`inline-flex items-center border rounded-[5px] px-1.5 py-px text-[11px] font-semibold tracking-[0.02em] ${k.cls}`}>{k.label}</span>;
}

export function fmtWhen(t: string | null | undefined, withDay = true): string {
  if (!t) return "—";
  if (t.startsWith("T+")) return t;
  const d = new Date(t.length === 16 ? `${t}:00` : t);
  if (Number.isNaN(d.getTime())) return t;
  return d.toLocaleString(undefined, withDay ? { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" } : { hour: "2-digit", minute: "2-digit" });
}

export function visText(m: number) {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`;
}

/** "Real-world · Shimla" → "Shimla"; synthetic → "Practice: Dense winter fog". */
export function friendlyName(s: SimulationRecord) {
  if (s.config.mode === "real") return s.scenario_name.replace(/^Real-world · /, "");
  return `Practice: ${s.scenario_name}`;
}

// ------------------------------------------------------------------ current check (shared across pages)
const KEY = "visim.currentCheck";
function readKey() { try { return localStorage.getItem(KEY); } catch { return null; } }
export const useCurrentCheck = create<{ simId: string | null; set: (id: string | null) => void }>((set) => ({
  simId: readKey(),
  set: (id) => { try { if (id) localStorage.setItem(KEY, id); else localStorage.removeItem(KEY); } catch { /* storage unavailable */ } set({ simId: id }); },
}));

// ------------------------------------------------------------------ place search (Nominatim policy: on submit only)
export function PlaceSearch({ onPick, placeholder = "Enter a city, road or destination…", autoQuery, compact, label = "Search for a place" }:
  { onPick: (p: PlaceRef) => void; placeholder?: string; autoQuery?: string | null; compact?: boolean; label?: string }) {
  const [q, setQ] = useState(autoQuery ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [items, setItems] = useState<GeoSearchResult[] | null>(null);
  const [src, setSrc] = useState("");
  const run = async (text: string) => {
    if (text.trim().length < 2) return;
    setBusy(true); setErr(null);
    try { const r = await api.geo.search(text.trim()); setItems(r.results); setSrc(r.source); } catch (e) { setErr(e); setItems(null); } finally { setBusy(false); }
  };
  useEffect(() => { if (autoQuery) run(autoQuery); }, [autoQuery]); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = (e: FormEvent) => { e.preventDefault(); run(q); };
  return (
    <div className="relative">
      <form onSubmit={submit} className="flex gap-2" role="search">
        <div className="relative flex-1">
          <MapPin className="size-5 absolute left-3 top-1/2 -translate-y-1/2 opacity-45" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label={label}
            className={`w-full ${compact ? "h-11 text-[15px]" : "h-14 text-lg"} pl-11 pr-3 field`} />
        </div>
        <button type="submit" disabled={busy} className={`${compact ? "h-11 px-4" : "h-14 px-6"} rounded-[4px] bg-forest text-ivory font-medium flex items-center gap-2 hover:bg-graphite disabled:opacity-60`}>
          {busy ? <Loader2 className="size-5 animate-spin" /> : <Search className="size-5" />}<span className="hidden sm:inline">Search</span>
        </button>
      </form>
      {err !== null && <div className="mt-2"><ErrorBox error={err} retry={() => run(q)} /></div>}
      {items && (
        <div className="mt-2 border border-ink/15 rounded-[4px] bg-white shadow-sm max-h-72 overflow-y-auto">
          <div className="flex justify-between items-center px-3 py-1.5 border-b border-ink/10 text-[11px] opacity-60">
            <span>{items.length ? `${items.length} place${items.length > 1 ? "s" : ""} found` : "No places found. Try another spelling or a nearby town."}</span>
            <button onClick={() => setItems(null)} aria-label="Close results"><X className="size-4" /></button>
          </div>
          {items.map((r, i) => (
            <button key={i} onClick={() => { onPick({ name: r.name, display_name: r.display_name, lat: r.lat, lon: r.lon, country: r.country, region: r.region, source: r.source }); setItems(null); setQ(r.name); }}
              className="w-full text-left px-3 py-2.5 border-b border-ink/5 hover:bg-mint/30 focus:bg-mint/30 focus:outline-none">
              <div className="font-medium">{r.name}</div>
              <div className="text-xs opacity-65 truncate">{r.display_name}</div>
            </button>
          ))}
          <div className="px-3 py-1 text-[10px] opacity-50">{src === "nominatim" ? "Search by OpenStreetMap" : "Search by Open-Meteo / GeoNames"}</div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ weather
const W_ITEMS: { key: "temperature_c" | "humidity_pct" | "wind_ms" | "rain_mm" | "snowfall_cm"; label: string; unit: string; icon: typeof Thermometer; d: number }[] = [
  { key: "temperature_c", label: "Temperature", unit: "°C", icon: Thermometer, d: 1 },
  { key: "humidity_pct", label: "Humidity", unit: "%", icon: Droplets, d: 0 },
  { key: "wind_ms", label: "Wind", unit: "m/s", icon: Wind, d: 1 },
  { key: "rain_mm", label: "Rain", unit: "mm/h", icon: CloudRain, d: 1 },
  { key: "snowfall_cm", label: "Snowfall", unit: "cm/h", icon: Snowflake, d: 1 },
];
const WMO: Record<number, string> = { 0: "Clear sky", 1: "Mainly clear", 2: "Partly cloudy", 3: "Overcast", 45: "Fog", 48: "Freezing fog", 51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle", 56: "Freezing drizzle", 57: "Freezing drizzle", 61: "Light rain", 63: "Rain", 65: "Heavy rain", 66: "Freezing rain", 67: "Freezing rain", 71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow grains", 80: "Rain showers", 81: "Rain showers", 82: "Heavy showers", 85: "Snow showers", 86: "Snow showers", 95: "Thunderstorm", 96: "Thunderstorm with hail", 99: "Thunderstorm with hail" };

export function weatherCondition(code: number | undefined | null) {
  return code == null ? null : WMO[Math.round(code)] ?? null;
}

/** Shows only the values the provider actually returned. Missing values are left out, never shown as 0. */
export function WeatherBox({ values, kind, time, place, dark }: {
  values: Partial<Record<string, number>>; kind: "forecast" | "historical" | "current"; time?: string | null; place?: string | null; dark?: boolean;
}) {
  const cond = weatherCondition(values.weather_code);
  const shown = W_ITEMS.filter((w) => values[w.key] != null);
  return (
    <div className={dark ? "text-ivory" : ""}>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <DataTag kind={kind === "historical" ? "history" : kind === "current" ? "actual" : "forecast"} />
        {time && <span className="text-xs opacity-65">{fmtWhen(time)}{place ? ` · ${place}` : ""}</span>}
      </div>
      {cond && <div className="flex items-center gap-2 font-display text-xl mb-3"><CloudSun className="size-5 opacity-70" />{cond}</div>}
      {shown.length === 0 ? <p className="text-sm opacity-65">The weather service returned no values for this time.</p> : (
        <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-5 gap-y-3">
          {shown.map(({ key, label, unit, icon: Icon, d }) => (
            <div key={key}>
              <dt className="text-xs opacity-60 flex items-center gap-1"><Icon className="size-3.5" />{label}</dt>
              <dd className="font-display text-2xl tabular-nums">{values[key]!.toFixed(d)}<span className="text-sm opacity-60 ml-0.5">{unit}</span></dd>
            </div>
          ))}
        </dl>
      )}
      <p className={`text-[10.5px] mt-3 ${dark ? "text-ivory/45" : "opacity-50"}`}>Weather data by Open-Meteo.com</p>
    </div>
  );
}

// ------------------------------------------------------------------ counts strip
export function LevelCounts({ counts, total }: { counts: Record<Level, number>; total: number }) {
  return (
    <div>
      <div className="flex h-3 rounded-full overflow-hidden bg-ink/10" role="img" aria-label="Share of roads by estimated risk">
        {LEVELS.map((l) => counts[l] > 0 && <div key={l} style={{ width: `${(100 * counts[l]) / Math.max(1, total)}%`, background: LEVEL_META[l].color }} />)}
      </div>
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-3">
        {LEVELS.map((l) => (
          <div key={l} className="border-l-4 pl-2" style={{ borderColor: LEVEL_META[l].color }}>
            <dt className="text-xs opacity-65">{LEVEL_META[l].label}</dt>
            <dd className="font-display text-2xl tabular-nums">{counts[l]}<span className="text-sm opacity-55"> road{counts[l] === 1 ? "" : "s"}</span></dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

// ------------------------------------------------------------------ road information panel (simple inspector)
export function RoadInfo({ result, summary, onClose }: { result: SimulationResult; summary: PlainSummary | null; onClose?: () => void }) {
  const sel = usePlayback((s) => s.selected);
  const frame = usePlayback((s) => s.frame);
  const i = useMemo(() => result.network.segments.findIndex((s) => s.segment_id === sel), [result, sel]);
  if (i < 0) return (
    <div className="p-5 text-sm opacity-70">Tap or click a road on the map or in 3D to see its estimated visibility, safety level and advice.</div>
  );
  const seg = result.network.segments[i];
  const pr = summary?.roads.find((r) => r.segment_id === seg.segment_id);
  const risk = sampleAt(result.series.risk, frame, i);
  const vis = sampleAt(result.series.visibility_m, frame, i);
  const lvl = levelFromCategory(categorize(risk, result.thresholds));
  const k = Math.min(result.times_h.length - 1, Math.round(frame));
  const t = result.series.temperature_c[k][i], rh = result.series.relative_humidity_pct[k][i], ws = result.series.wind_speed_ms[k][i];
  const timeLabel = result.weather?.times_local_sim[k] ?? `T+${result.times_h[k].toFixed(1)} h`;
  const place = summary?.place;
  return (
    <div className="p-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-xs opacity-60">{place ?? "Selected area"}</div>
          <h3 className="font-display text-xl leading-tight">{seg.road_name ?? (result.mode === "real" ? `Unnamed ${String(seg.road_class ?? "road").replace("_", " ")}` : `Road ${i + 1}`)}</h3>
        </div>
        {onClose && <button onClick={onClose} aria-label="Close road information" className="opacity-60 hover:opacity-100"><X className="size-5" /></button>}
      </div>
      <div className="text-xs opacity-60 mt-1">At {fmtWhen(timeLabel)}</div>
      <div className="mt-4"><LevelBadge level={lvl} size="lg" /></div>
      <dl className="grid grid-cols-2 gap-4 mt-4">
        <div><dt className="text-xs opacity-60">Estimated visibility</dt><dd className="font-display text-2xl">{visText(vis)}</dd></div>
        <div><dt className="text-xs opacity-60">Trend over the period</dt><dd className="font-display text-xl">{pr ? { rising: "Getting worse", falling: "Improving", steady: "About the same" }[pr.trend] : "—"}</dd></div>
        {pr && <div className="col-span-2"><dt className="text-xs opacity-60">Worst expected</dt><dd className="text-sm"><LevelBadge level={pr.peak_level} size="sm" /> around {fmtWhen(pr.peak_time)} · lowest visibility {visText(pr.min_visibility_m)}</dd></div>}
      </dl>
      <div className="mt-4 border-t border-ink/10 pt-3">
        <div className="flex items-center gap-2 mb-2"><span className="text-xs opacity-60">Weather here</span><DataTag kind={result.mode === "real" ? (result.weather?.provenance.mode === "historical" ? "history" : "forecast") : "practice"} /></div>
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          <span>{t.toFixed(1)} °C</span><span>humidity {rh.toFixed(0)} %</span><span>wind {ws.toFixed(1)} m/s</span>
        </div>
      </div>
      <div className="mt-4 p-3 rounded-[4px] text-sm" style={{ background: `${LEVEL_META[lvl].color}22`, borderLeft: `4px solid ${LEVEL_META[lvl].color}` }}>
        {GUIDANCE[lvl]}
      </div>
      <p className="text-[10.5px] opacity-50 mt-3">Visibility and safety level are model estimates, not measurements from roadside sensors.</p>
    </div>
  );
}

// ------------------------------------------------------------------ section shell
export function Panel({ title, kicker, children, className = "", action }: { title?: string; kicker?: string; children: ReactNode; className?: string; action?: ReactNode }) {
  return (
    <section className={`bg-white border border-ink/10 rounded-[6px] p-5 md:p-6 ${className}`}>
      {(title || kicker) && (
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>{kicker && <div className="text-xs uppercase tracking-[0.12em] opacity-55">{kicker}</div>}{title && <h2 className="font-display text-xl md:text-2xl">{title}</h2>}</div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}
