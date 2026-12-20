import { Area, AreaChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Info } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ErrorBox, Loading } from "../../components/common/ui";
import { DownloadButtons } from "../../components/user/CheckResults";
import { NoChecksYet, ResultPicker, useChosenCheck } from "../../components/user/ResultPicker";
import { DataTag, fmtWhen, GUIDANCE, LEVEL_META, LEVELS, LevelBadge, Panel, visText } from "../../components/user/simple";
import { useAsync } from "../../hooks/useAsync";
import { api } from "../../services/api";
import type { Level } from "../../types/api";

const TREND = { rising: { t: "Getting worse", i: ArrowUpRight }, falling: { t: "Improving", i: ArrowDownRight }, steady: { t: "About the same", i: ArrowRight } };

export default function TravelSafety() {
  const pick = useChosenCheck();
  const sum = useAsync(() => (pick.simId ? api.checks.summary(pick.simId) : Promise.resolve(null)), [pick.simId]);
  const [show, setShow] = useState<Level | "attention">("attention");
  if (!pick.simId) return <NoChecksYet loading={pick.loading} />;
  if (sum.error) return <ErrorBox error={sum.error} retry={sum.reload} />;
  const s = sum.data;
  if (!s) return <Loading />;
  const real = s.mode === "real";
  const roads = s.roads.filter((r) => show === "attention" ? (r.peak_level === "high" || r.peak_level === "critical") : r.peak_level === show);
  const chart = s.timeline.map((t) => ({ ...t, label: fmtWhen(t.time, !real ? true : false) }));
  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="font-display text-3xl md:text-4xl">Travel safety</h1>
          <p className="opacity-70 mt-1">{s.place ?? "Selected area"} · {fmtWhen(s.period.from)} – {fmtWhen(s.period.to, false)}</p></div>
        <ResultPicker {...pick} />
      </div>

      <section className="rounded-[6px] p-6 flex flex-wrap items-center gap-5" style={{ background: LEVEL_META[s.overall.level].color, color: LEVEL_META[s.overall.level].ink }}>
        <div className="flex-1 min-w-[16rem]">
          <div className="text-xs uppercase tracking-[0.14em] opacity-80">Current area safety overview</div>
          <div className="font-display text-3xl mt-1">{s.overall.title}</div>
          <p className="mt-1 opacity-95">{s.overall.text}</p>
        </div>
        <div className="text-sm space-y-1">
          <div>Right now: <b>{LEVEL_META[s.now.level].label}</b></div>
          <div>Roads analysed: <b>{s.roads_analyzed}</b></div>
          {s.lowest_visibility && <div>Lowest estimated visibility: <b>{s.lowest_visibility.text}</b></div>}
        </div>
      </section>

      <div className="grid lg:grid-cols-[1.3fr_1fr] gap-6">
        <Panel kicker="Forecast timeline" title="When is risk expected to change?">
          <div className="flex flex-wrap gap-2 mb-2"><DataTag kind="estimate" /><span className="text-xs opacity-60">number of roads at each estimated safety level</span></div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chart} margin={{ left: -18, right: 8, top: 6 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#00000014" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Area type="monotone" dataKey="roads_high_or_worse" name="High or critical" stackId="1" stroke={LEVEL_META.high.color} fill={LEVEL_META.high.color} fillOpacity={0.75} />
                <Area type="monotone" dataKey="roads_moderate" name="Moderate" stackId="1" stroke={LEVEL_META.moderate.color} fill={LEVEL_META.moderate.color} fillOpacity={0.6} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          {real && chart.some((c) => c.humidity_pct != null) && (
            <>
              <div className="flex flex-wrap gap-2 mt-4 mb-1"><DataTag kind={s.weather_now?.kind === "historical" ? "history" : "forecast"} /><span className="text-xs opacity-60">humidity from the weather service</span></div>
              <div className="h-28">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chart} margin={{ left: -18, right: 8, top: 4 }}>
                    <XAxis dataKey="label" tick={{ fontSize: 10 }} interval="preserveStartEnd" />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 10 }} unit="%" />
                    <Tooltip />
                    <Line type="monotone" dataKey="humidity_pct" name="Humidity %" stroke="#0fb8a9" dot={false} strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </>
          )}
          <p className="text-sm mt-3">{s.risk_window ? <>Increased risk expected from <b>{fmtWhen(s.risk_window.from)}</b> to <b>{fmtWhen(s.risk_window.to)}</b>{s.risk_window.until_end ? " (may continue after this period)" : ""}.</> : "No period of high estimated risk in this time window."}</p>
        </Panel>
        <div className="space-y-6">
          <Panel kicker="Why" title="Weather-related risk factors">
            <ul className="space-y-2 text-[15px]">{s.reasons.map((r) => <li key={r} className="flex gap-2"><Info className="size-4 mt-1 shrink-0 opacity-60" />{r}</li>)}</ul>
          </Panel>
          <Panel kicker="Safety suggestions" title="Before you go">
            <ul className="space-y-2">{s.advice.map((r) => <li key={r} className="flex gap-2"><span className="mt-2 size-1.5 rounded-full bg-burnt shrink-0" />{r}</li>)}</ul>
          </Panel>
        </div>
      </div>

      <Panel kicker="Roads" title="Road-by-road estimates"
        action={<div className="flex flex-wrap gap-1 text-xs">
          {(["attention", ...LEVELS] as const).map((k) => (
            <button key={k} onClick={() => setShow(k)} aria-pressed={show === k} className={`px-2.5 py-1.5 rounded-[3px] border ${show === k ? "bg-forest text-ivory border-forest" : "border-ink/20"}`}>
              {k === "attention" ? `Needs attention (${s.counts_peak.high + s.counts_peak.critical})` : `${LEVEL_META[k].short} (${s.counts_peak[k]})`}
            </button>))}
        </div>}>
        {roads.length === 0 ? <p className="opacity-65">No roads in this group.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs opacity-60 border-b border-ink/10"><th className="py-2 pr-3">Road</th><th className="pr-3">Worst expected</th><th className="pr-3">Lowest visibility</th><th className="pr-3">Around</th><th className="pr-3">Trend</th><th /></tr></thead>
              <tbody>
                {roads.slice(0, 60).map((r) => { const T = TREND[r.trend]; return (
                  <tr key={r.segment_id} className="border-b border-ink/5">
                    <td className="py-2.5 pr-3 font-medium">{r.name ?? <span className="opacity-60">Unnamed {r.road_kind ?? "road"}</span>}</td>
                    <td className="pr-3"><LevelBadge level={r.peak_level} size="sm" /></td>
                    <td className="pr-3 tabular-nums">{visText(r.min_visibility_m)}</td>
                    <td className="pr-3">{fmtWhen(r.peak_time)}</td>
                    <td className="pr-3"><span className="inline-flex items-center gap-1"><T.i className="size-4" />{T.t}</span></td>
                    <td><Link className="underline text-xs" to={`/user/map?sim=${pick.simId}&road=${encodeURIComponent(r.segment_id)}`}>Show on map</Link></td>
                  </tr>); })}
              </tbody>
            </table>
            {roads.length > 60 && <p className="text-xs opacity-60 mt-2">Showing 60 of {roads.length} roads. Download the road list for all of them.</p>}
          </div>
        )}
        {show !== "attention" && <p className="text-sm mt-3 opacity-80">{GUIDANCE[show]}</p>}
      </Panel>

      <Panel><div className="flex flex-wrap items-center justify-between gap-3"><DownloadButtons simId={pick.simId} /><p className="text-xs opacity-60 max-w-xl">{s.disclaimer}</p></div></Panel>
    </div>
  );
}
