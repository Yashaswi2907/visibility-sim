import { Box, CheckCircle2, ChevronDown, Clock, Download, Droplets, FileJson, FileSpreadsheet, Gauge, Lightbulb, Map as MapIcon, RefreshCw, Ruler, ShieldAlert, Snowflake, Wind } from "lucide-react";
import type { PlainSummary } from "../../types/api";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useAsync, useResults } from "../../hooks/useAsync";
import { api, downloadExport } from "../../services/api";
import { toast, usePlayback } from "../../store";
import { ErrorBox, Loading } from "../common/ui";
import Timeline from "../timeline/Timeline";
import { DataTag, fmtWhen, LEVEL_META, LevelBadge, LevelCounts, Panel, RoadInfo, visText, WeatherBox } from "./simple";

const GeoMap = lazy(() => import("../geo/GeoMap"));
const RoadScene = lazy(() => import("../scene3d/RoadScene"));

export function DownloadButtons({ simId, compact }: { simId: string; compact?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const dl = async (f: string, label: string) => {
    setBusy(f);
    try { await downloadExport(simId, f); toast.success(`${label} downloaded`); } catch (e) { toast.error(e instanceof Error ? e.message : "Download failed"); } finally { setBusy(null); }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button onClick={() => dl("user_pdf", "Report")} disabled={!!busy} className="h-11 px-4 rounded-[4px] bg-forest text-ivory flex items-center gap-2 hover:bg-graphite disabled:opacity-60">
        <Download className="size-4" />{busy === "user_pdf" ? "Preparing…" : "Download report (PDF)"}
      </button>
      {!compact && (
        <details className="text-sm">
          <summary className="cursor-pointer opacity-70 px-2 py-2">More formats</summary>
          <div className="flex flex-wrap gap-2 mt-1">
            <button onClick={() => dl("csv_risk", "Road list (CSV)")} disabled={!!busy} className="h-9 px-3 rounded-[4px] border border-ink/20 flex items-center gap-1.5"><FileSpreadsheet className="size-4" />Road list (CSV)</button>
            <button onClick={() => dl("json", "Data (JSON)")} disabled={!!busy} className="h-9 px-3 rounded-[4px] border border-ink/20 flex items-center gap-1.5"><FileJson className="size-4" />Full data (JSON)</button>
          </div>
        </details>
      )}
    </div>
  );
}

const ACTION_ICONS: Record<string, typeof Gauge> = { gauge: Gauge, ruler: Ruler, lightbulb: Lightbulb, snowflake: Snowflake, droplets: Droplets, wind: Wind, clock: Clock, check: CheckCircle2, refresh: RefreshCw };

/** At most three short, context-aware actions; detail is behind "Why this matters". */
export function ActionCards({ actions }: { actions: PlainSummary["actions"] }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ul className="grid sm:grid-cols-3 gap-3">
      {actions.map((x) => {
        const Icon = ACTION_ICONS[x.icon] ?? ShieldAlert;
        return (
          <li key={x.key} className="rounded-[14px] bg-glacier/35 p-3.5">
            <Icon className="size-6 text-turquoise" />
            <div className="font-semibold mt-2">{x.title}</div>
            <p className="text-sm opacity-80 mt-0.5">{x.text}</p>
            <button onClick={() => setOpen(open === x.key ? null : x.key)} aria-expanded={open === x.key} className="mt-2 text-xs opacity-60 hover:opacity-100 flex items-center gap-1">
              Why this matters<ChevronDown className={`size-3.5 ${open === x.key ? "rotate-180" : ""}`} /></button>
            {open === x.key && <p className="text-xs opacity-75 mt-1">{x.why}</p>}
          </li>
        );
      })}
    </ul>
  );
}

/** The understandable result page for one completed check (real or practice). */
export default function CheckResults({ simId }: { simId: string }) {
  const sum = useAsync(() => api.checks.summary(simId), [simId]);
  const res = useResults(simId);
  const result = res.data?.result ?? null;
  const setSteps = usePlayback((s) => s.setSteps);
  const select = usePlayback((s) => s.select);
  const [view, setView] = useState<"map" | "3d">("map");
  const [countsWhen, setCountsWhen] = useState<"peak" | "now">("peak");
  useEffect(() => { if (result) { setSteps(result.times_h.length); select(null, false); if (result.mode !== "real") setView("3d"); } }, [result, setSteps, select]);
  const opt = useMemo(() => {
    const runs = res.data?.optimization.runs;
    if (!runs) return null;
    return runs.milp?.assignments ? runs.milp : runs.greedy?.assignments ? runs.greedy : null;
  }, [res.data]);

  if (sum.error || res.error) return <ErrorBox error={sum.error ?? res.error} retry={() => { sum.reload(); }} />;
  if (!sum.data || !result) return <Loading label="Preparing your results" />;
  const s = sum.data;
  const meta = LEVEL_META[s.overall.level];
  const real = s.mode === "real";
  const attention = s.roads.filter((r) => r.peak_level === "high" || r.peak_level === "critical");

  return (
    <div className="space-y-6">
      {/* ---------------------------------------------------------------- overall */}
      <section className="rounded-[6px] overflow-hidden border border-ink/10">
        <div className="p-6 md:p-8" style={{ background: meta.color, color: meta.ink }}>
          <div className="text-xs uppercase tracking-[0.14em] opacity-80">Estimated road conditions · {real ? "model estimate from real roads and weather" : "practice scenario"}</div>
          <h2 className="font-display text-3xl md:text-4xl mt-2">{s.overall.title}</h2>
          <p className="mt-2 max-w-2xl text-[15px] opacity-95">{s.overall.text}</p>
          <p className="mt-3 text-sm opacity-85">Worst estimated conditions during {fmtWhen(s.period.from)} – {fmtWhen(s.period.to, !s.period.from?.startsWith("T+"))}. Right now: <b>{LEVEL_META[s.now.level].label.toLowerCase()}</b>.</p>
        </div>
        <div className="bg-white p-5 md:p-6 grid md:grid-cols-3 gap-5">
          <div>
            <div className="text-xs opacity-60">Location</div>
            <div className="font-display text-xl">{s.place ?? "Selected area"}</div>
            {s.place_detail && <div className="text-xs opacity-60 line-clamp-2">{s.place_detail}</div>}
          </div>
          <div>
            <div className="text-xs opacity-60">Lowest estimated visibility</div>
            <div className="font-display text-xl">{s.lowest_visibility ? s.lowest_visibility.text.replace("about ", "≈ ") : "—"}</div>
            {s.lowest_visibility && <div className="text-xs opacity-60">{s.lowest_visibility.road ? `${s.lowest_visibility.road}, ` : ""}{fmtWhen(s.lowest_visibility.time)}</div>}
          </div>
          <div>
            <div className="text-xs opacity-60">Expected time of increased risk</div>
            <div className="font-display text-xl">{s.risk_window ? `${fmtWhen(s.risk_window.from)} → ${fmtWhen(s.risk_window.to, false)}` : "None expected"}</div>
            {s.risk_window?.until_end && <div className="text-xs opacity-60">May continue after the period checked</div>}
          </div>
        </div>
      </section>

      <div className="grid lg:grid-cols-[1.1fr_0.9fr] gap-6">
        <Panel kicker="Road safety overview" title={`${s.roads_analyzed} roads analysed`}
          action={<div className="flex text-xs border border-ink/15 rounded-[3px] overflow-hidden" role="tablist">
            {(["peak", "now"] as const).map((k) => <button key={k} role="tab" aria-selected={countsWhen === k} onClick={() => setCountsWhen(k)} className={`px-2.5 py-1.5 ${countsWhen === k ? "bg-forest text-ivory" : ""}`}>{k === "peak" ? "Worst expected" : "Right now"}</button>)}
          </div>}>
          <LevelCounts counts={countsWhen === "peak" ? s.counts_peak : s.counts_now} total={s.roads_analyzed} />
          <p className="text-xs opacity-60 mt-3">{countsWhen === "peak" ? "Each road is counted by the highest estimated risk it reaches during the period." : "Estimated risk at the start of the period."}</p>
        </Panel>
        <Panel kicker="Weather conditions" title={real ? "Weather at the start" : "Practice weather"}>
          {s.weather_now ? <WeatherBox values={s.weather_now.values} kind={s.weather_now.kind} time={s.weather_now.time} />
            : <p className="text-sm opacity-70">This practice scenario uses generated weather, not a real forecast.</p>}
        </Panel>
      </div>

      {/* ---------------------------------------------------------------- map / 3D */}
      <section className="rounded-[6px] overflow-hidden border border-ink/10 bg-forest text-ivory">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-ivory/10">
          <div className="flex gap-1" role="tablist" aria-label="Map view">
            {real && <button role="tab" aria-selected={view === "map"} onClick={() => setView("map")} className={`h-10 px-4 rounded-[3px] flex items-center gap-2 ${view === "map" ? "bg-ivory text-forest" : "hover:bg-ivory/10"}`}><MapIcon className="size-4" />Road map</button>}
            <button role="tab" aria-selected={view === "3d"} onClick={() => setView("3d")} className={`h-10 px-4 rounded-[3px] flex items-center gap-2 ${view === "3d" ? "bg-ivory text-forest" : "hover:bg-ivory/10"}`}><Box className="size-4" />Explore in 3D</button>
          </div>
          <div className="flex items-center gap-3 text-xs">
            {(["low", "moderate", "high", "critical"] as const).map((l) => <span key={l} className="flex items-center gap-1.5"><span className="inline-block w-4 h-1.5 rounded" style={{ background: LEVEL_META[l].color }} />{LEVEL_META[l].short}</span>)}
          </div>
        </div>
        <div className="grid lg:grid-cols-[1fr_340px]">
          <div className="relative h-[460px] md:h-[540px]">
            <Suspense fallback={<Loading />}>
              {view === "map" && real
                ? <GeoMap simple className="absolute inset-0 h-full w-full" result={result} optimization={opt} regionRing={result.geo?.region.ring} defaultLayers={{ predicted: false }} />
                : <div className="absolute inset-0"><RoadScene result={result} optimization={opt} className="h-full w-full" /></div>}
            </Suspense>
          </div>
          <div className="bg-paper text-ink max-h-[540px] overflow-y-auto"><RoadInfo result={result} summary={s} /></div>
        </div>
        <div className="px-4 py-3 border-t border-ivory/10">
          <Timeline times={result.times_h} />
          <p className="text-[11px] text-ivory/55 mt-2">
            {view === "3d" ? "The fog animation shows the model's estimated fog over the selected roads. Drag to rotate, scroll to zoom." : "Road colours show the model's estimated safety level at the time on the slider. Press play to watch it change."}
          </p>
        </div>
      </section>

      <div className="grid lg:grid-cols-2 gap-6">
        <Panel kicker="Why" title="What drives this estimate">
          <ul className="space-y-2">{s.reasons.map((r) => <li key={r} className="flex gap-2"><span className="mt-2 size-1.5 rounded-full bg-burnt shrink-0" />{r}</li>)}</ul>
          <p className="text-xs opacity-55 mt-3">Based on the weather data for the busiest time of the period.</p>
        </Panel>
        <Panel kicker="Recommended actions" title="What should you do?">
          <ActionCards actions={s.actions} />
        </Panel>
      </div>

      {attention.length > 0 && (
        <Panel kicker="Roads requiring attention" title={`${attention.length} road${attention.length > 1 ? "s" : ""} with high estimated risk`}>
          <ul className="divide-y divide-ink/10">
            {attention.slice(0, 10).map((r) => (
              <li key={r.segment_id}>
                <button onClick={() => usePlayback.getState().select(r.segment_id, true)} className="w-full text-left py-3 flex flex-wrap items-center gap-3 hover:bg-mint/20 px-2 -mx-2 rounded">
                  <LevelBadge level={r.peak_level} size="sm" />
                  <span className="font-medium flex-1 min-w-[12rem]">{r.name ?? `Unnamed ${r.road_kind ?? "road"}`}</span>
                  <span className="text-sm opacity-70">lowest visibility {visText(r.min_visibility_m)} · worst around {fmtWhen(r.peak_time)}</span>
                </button>
              </li>
            ))}
          </ul>
          {attention.length > 10 && <p className="text-xs opacity-60 mt-2">Showing the 10 most affected roads. <Link className="underline" to={`/user/safety?sim=${simId}`}>See all in Travel Safety</Link>.</p>}

        </Panel>
      )}

      {s.measures.length > 0 && (
        <Panel kicker="Smart safety planning" title="Suggested safety measures">
          <p className="text-sm opacity-75 mb-3">With a limited budget, the planner suggests where warning signs, speed limits or patrols would help most. These are suggestions for road authorities. Nothing has been put in place on the road.</p>
          <ul className="grid sm:grid-cols-2 gap-2">
            {s.measures.slice(0, 8).map((m, i) => (
              <li key={i} className="text-sm border border-ink/10 rounded p-2.5"><b>{m.measure}</b><br /><span className="opacity-70">{m.road ?? "Unnamed road"} · {fmtWhen(m.from)} – {fmtWhen(m.to, false)}</span></li>
            ))}
          </ul>
        </Panel>
      )}

      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <DownloadButtons simId={simId} />
          <div className="flex gap-3 text-sm">
            <Link className="underline" to={`/user/safety?sim=${simId}`}>Travel safety details</Link>
            <Link className="underline" to={`/user/map?sim=${simId}`}>Open full map</Link>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2 items-center text-xs">
          {real ? <><DataTag kind={s.weather_now?.kind === "historical" ? "history" : "forecast"} /><span className="opacity-60">Roads © OpenStreetMap contributors · Weather by Open-Meteo.com</span></> : <DataTag kind="practice" />}
          <DataTag kind="estimate" /><span className="opacity-60">visibility, safety level and suggestions</span>
        </div>
        <p className="text-xs opacity-60 mt-3">{s.disclaimer}</p>
      </Panel>
    </div>
  );
}
