import { ExternalLink, X } from "lucide-react";
import { useMemo } from "react";
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { usePlayback } from "../../store";
import type { OptReport, SimulationResult, WeatherDatasetResponse } from "../../types/api";
import { categorize, fmtDate, fmtHours, fmtVis, fmtWindows, RISK_COLORS } from "../../utils/risk";
import { RiskBadge, Tip } from "../common/ui";
import { sampleAt } from "../scene3d/geometry";
import { TIPS } from "../simulation/SegmentPanel";

/** Small provenance tag. Text, not colour alone, carries the meaning. */
export function SourceTag({ kind }: { kind: "REAL DATA" | "MODELLED" | "FORECAST" | "HISTORICAL" | "SYNTHETIC" | "ASSUMED" | "DERIVED" }) {
  const cls = {
    "REAL DATA": "border-sage text-sage", MODELLED: "border-burnt text-burnt", FORECAST: "border-brass text-brass",
    HISTORICAL: "border-[#6d8aa0] text-[#6d8aa0]", SYNTHETIC: "border-stone text-stone", ASSUMED: "border-stone text-stone",
    DERIVED: "border-brass text-brass",
  }[kind];
  return <span className={`inline-block border rounded-[2px] px-1 py-px font-mono text-[9.5px] tracking-[0.12em] ${cls}`}>{kind}</span>;
}

function Row({ k, v, tag }: { k: string; v: React.ReactNode; tag?: Parameters<typeof SourceTag>[0]["kind"] }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1 border-b border-current/8 text-[13px]">
      <span className="opacity-60 shrink-0">{k}</span>
      <span className="font-mono text-right break-all">{v ?? <span className="opacity-50">unavailable</span>}{tag && <span className="ml-1.5"><SourceTag kind={tag} /></span>}</span>
    </div>
  );
}

const n = (x: number | null | undefined, d = 1, u = "") => (x === null || x === undefined || Number.isNaN(x) ? null : `${x.toFixed(d)}${u}`);

// ---------------------------------------------------------------------------- weather panel
export function WeatherPanel({ data, title }: { data: WeatherDatasetResponse; title?: string }) {
  const p = data.provenance;
  const isHist = p.mode === "historical";
  const cur = data.current?.[0];
  const series = useMemo(() => data.times_local.map((t, k) => ({
    t: t.slice(5, 16).replace("T", " "),
    T: data.hourly.temperature_2m?.[0]?.[k] ?? null,
    Td: data.hourly.dew_point_2m?.[0]?.[k] ?? null,
    RH: data.hourly.relative_humidity_2m?.[0]?.[k] ?? null,
  })), [data]);
  const u = (k: string) => p.units[k] ?? "";
  return (
    <div className="space-y-3 text-sm">
      <div>
        <div className="flex items-center gap-2 flex-wrap"><SourceTag kind="REAL DATA" /><SourceTag kind={isHist ? "HISTORICAL" : "FORECAST"} /></div>
        <div className="font-display text-lg mt-1.5">{title ?? "Weather — Open-Meteo"}</div>
        <div className="text-xs opacity-70 leading-relaxed">{p.data_type}</div>
      </div>
      {cur && (
        <div>
          <div className="label-caps opacity-60 mb-1">Current conditions · {String(cur.time).replace("T", " ")} ({p.timezone})</div>
          <Row k="Temperature" v={n(cur.temperature_2m as number, 1, " °C")} />
          <Row k="Relative humidity" v={n(cur.relative_humidity_2m as number, 0, " %")} />
          <Row k="Dew point" v={n(cur.dew_point_2m as number, 1, " °C")} />
          <Row k="Wind" v={cur.wind_speed_10m !== undefined ? `${n(cur.wind_speed_10m as number, 1)} m/s from ${n(cur.wind_direction_10m as number, 0)}°` : null} />
          <Row k="Gusts" v={n(cur.wind_gusts_10m as number, 1, " m/s")} />
          <Row k="Precipitation" v={n(cur.precipitation as number, 2, " mm")} />
          <Row k="Snowfall" v={n(cur.snowfall as number, 2, " cm")} />
          <Row k="Cloud cover" v={n(cur.cloud_cover as number, 0, " %")} />
          <Row k="Visibility (model)" v={n(cur.visibility as number, 0, " m")} />
          <Row k="Pressure" v={n(cur.surface_pressure as number, 1, " hPa")} />
        </div>
      )}
      {!cur && (
        <div>
          <div className="label-caps opacity-60 mb-1">First hour · {data.times_local[0]?.replace("T", " ")} ({p.timezone})</div>
          <Row k="Temperature" v={n(data.hourly.temperature_2m?.[0]?.[0], 1, ` ${u("temperature_2m")}`)} />
          <Row k="Relative humidity" v={n(data.hourly.relative_humidity_2m?.[0]?.[0], 0, " %")} />
          <Row k="Dew point" v={n(data.hourly.dew_point_2m?.[0]?.[0], 1, " °C")} />
          <Row k="Wind" v={n(data.hourly.wind_speed_10m?.[0]?.[0], 1, " m/s")} />
          <Row k="Precipitation" v={n(data.hourly.precipitation?.[0]?.[0], 2, " mm")} />
          <Row k="Snowfall" v={n(data.hourly.snowfall?.[0]?.[0], 2, " cm")} />
          <Row k="Visibility" v={n(data.hourly.visibility?.[0]?.[0], 0, " m")} />
        </div>
      )}
      <div className="h-36">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={series} margin={{ top: 4, right: 4, left: -18, bottom: 0 }}>
            <CartesianGrid strokeOpacity={0.08} />
            <XAxis dataKey="t" tick={{ fontSize: 9 }} interval="preserveStartEnd" minTickGap={30} />
            <YAxis yAxisId="t" tick={{ fontSize: 9 }} />
            <YAxis yAxisId="rh" orientation="right" domain={[0, 100]} tick={{ fontSize: 9 }} width={28} />
            <Tooltip /><Legend wrapperStyle={{ fontSize: 10 }} />
            <Line yAxisId="t" dataKey="T" name="T °C" stroke="#c56d43" dot={false} isAnimationActive={false} connectNulls={false} />
            <Line yAxisId="t" dataKey="Td" name="Td °C" stroke="#397bc4" dot={false} isAnimationActive={false} />
            <Line yAxisId="rh" dataKey="RH" name="RH %" stroke="#1a3459" strokeDasharray="3 2" dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="text-[11px] opacity-70 space-y-0.5 font-mono">
        <div>source: {p.source} · {p.provider_api}</div>
        <div>retrieved: {fmtDate(p.retrieved_at)}{p.cache?.hit ? ` (cached, ${Math.round(p.cache.age_s / 60)} min old)` : ""}</div>
        <div>period: {p.first_time_local} → {p.last_time_local} ({p.timezone})</div>
        <div>grid cell: {p.grid_points.map((g) => `${g.lat.toFixed(3)}, ${g.lon.toFixed(3)} @ ${g.elevation_m ?? "?"} m`).join(" | ")}</div>
        {p.missing_variables.length > 0 && <div>not provided: {p.missing_variables.join(", ")}</div>}
        <div><a className="underline" href="https://open-meteo.com/" target="_blank" rel="noreferrer">Weather data by Open-Meteo.com</a> (CC BY 4.0)</div>
      </div>
      {data.warnings?.map((w) => <div key={w} className="text-xs border-l-2 border-brass pl-2">{w}</div>)}
    </div>
  );
}

// ---------------------------------------------------------------------------- segment inspector (real)
export function RealSegmentInspector({ result, opt, onClose }: { result: SimulationResult; opt?: OptReport | null; onClose?: () => void }) {
  const selected = usePlayback((s) => s.selected);
  const frame = usePlayback((s) => s.frame);
  const i = result.network.segments.findIndex((s) => s.segment_id === selected);
  const w = result.weather!;
  const series = useMemo(() => (i < 0 ? [] : result.times_h.map((_, k) => ({
    t: w.times_local_sim[k]?.slice(11, 16), visibility: result.series.visibility_m[k][i], risk: result.series.risk[k][i],
    residual: opt?.residual_risk ? opt.residual_risk[k][i] : undefined,
  }))), [result, i, opt, w]);
  if (i < 0) {
    return <div className="p-4 text-sm opacity-70"><div className="label-caps mb-2">Segment inspector</div>Click a road on the map or in the 3D twin to inspect real road data, the weather assigned to it and the modelled hazard.</div>;
  }
  const s = result.network.segments[i];
  const k = Math.min(result.times_h.length - 1, Math.round(frame));
  const at = (arr: number[][]) => sampleAt(arr, frame, i);
  const risk = at(result.series.risk);
  const hz = result.hazard[i];
  const gi = s.weather_grid_index ?? 0;
  const hourKey = (w.times_local_sim[k] ?? "").slice(0, 13) + ":00";
  const h = w.times_local.indexOf(hourKey);
  const raw = (name: string) => (h >= 0 ? w.hourly[name]?.[gi]?.[h] ?? null : null);
  const grid = w.provenance.grid_points[gi];
  const assigned = (opt?.assignments ?? []).filter((a) => a.segment_id === s.segment_id);
  const prov = result.series_provenance ?? {};
  return (
    <div className="p-4 space-y-4 text-sm">
      <div className="flex justify-between items-start gap-2">
        <div className="min-w-0">
          <div className="label-caps opacity-60">{s.segment_id}</div>
          <div className="font-display text-xl leading-tight">{s.road_name ?? <span className="opacity-60">Unnamed road</span>}</div>
          <div className="text-xs opacity-65 capitalize">{(s.road_class ?? "road").replace("_", " ")}{s.road_ref ? ` · ${s.road_ref}` : ""}</div>
        </div>
        {onClose && <button onClick={onClose} aria-label="Close inspector" className="opacity-60 hover:opacity-100"><X className="size-4" /></button>}
      </div>

      <section>
        <div className="flex items-center gap-2 mb-1"><SourceTag kind="REAL DATA" /><span className="label-caps opacity-60">OpenStreetMap road</span></div>
        <Row k="OSM way" v={<a className="underline inline-flex items-center gap-1" href={s.osm_url} target="_blank" rel="noreferrer">{s.osm_id}<ExternalLink className="size-3" /></a>} />
        <Row k="Length (geodesic)" v={`${s.length_m.toFixed(1)} m`} />
        <Row k="Midpoint" v={s.midpoint_latlon ? `${s.midpoint_latlon[0].toFixed(5)}, ${s.midpoint_latlon[1].toFixed(5)}` : null} />
        <Row k="Speed limit" v={s.speed_source?.startsWith("ASSUMED") ? `${s.speed_kmh} km/h` : `${s.speed_kmh} km/h`} tag={s.speed_source?.startsWith("ASSUMED") ? "ASSUMED" : undefined} />
        <Row k="Surface" v={s.surface} />
        <Row k="Lanes" v={s.lanes} />
        <Row k="One-way" v={s.oneway === null || s.oneway === undefined ? null : s.oneway ? "yes" : "no"} />
        <Row k="Bridge / tunnel" v={s.bridge || s.tunnel ? [s.bridge ? "bridge" : "", s.tunnel ? "tunnel" : ""].filter(Boolean).join(", ") : s.bridge === false || s.tunnel === false ? "no" : null} />
        <Row k="Elevation" v={s.elevation_m !== null && s.elevation_m !== undefined ? `${s.elevation_m} m` : null} />
        <Row k="Grade" v={s.grade !== null && s.grade !== undefined ? `${(s.grade * 100).toFixed(1)} %` : null} />
      </section>

      <section>
        <div className="flex items-center gap-2 mb-1"><SourceTag kind="REAL DATA" /><SourceTag kind={w.provenance.mode === "historical" ? "HISTORICAL" : "FORECAST"} /></div>
        <div className="text-[11px] opacity-65 mb-1">Open-Meteo grid cell {gi + 1} ({grid?.lat.toFixed(3)}, {grid?.lon.toFixed(3)}), {s.weather_grid_distance_m?.toFixed(0)} m from the segment · hour {hourKey.replace("T", " ")}</div>
        <Row k="Temperature" v={n(raw("temperature_2m"), 1, " °C")} />
        <Row k="Relative humidity" v={n(raw("relative_humidity_2m"), 0, " %")} />
        <Row k="Dew point" v={n(raw("dew_point_2m"), 1, " °C")} />
        <Row k="Wind" v={raw("wind_speed_10m") !== null ? `${n(raw("wind_speed_10m"), 1)} m/s from ${n(raw("wind_direction_10m"), 0)}°` : null} />
        <Row k="Precipitation" v={n(raw("precipitation"), 2, " mm")} />
        <Row k="Snowfall" v={n(raw("snowfall"), 2, " cm")} />
        <Row k="Provider visibility" v={n(raw("visibility"), 0, " m")} />
        {prov.temperature_c?.includes("MODELLED") && (
          <Row k="Temp. used (elev.-adjusted)" v={`${at(result.series.temperature_c).toFixed(1)} °C`} tag="MODELLED" />
        )}
      </section>

      <section>
        <div className="flex items-center gap-2 mb-1"><SourceTag kind="MODELLED" /><span className="label-caps opacity-60">VisibilitySim model</span></div>
        <Row k="Fog concentration" v={at(result.series.fog).toFixed(3)} />
        <Row k={"Visibility"} v={fmtVis(at(result.series.visibility_m))} />
        <Row k="Risk now" v={<span style={{ color: RISK_COLORS[categorize(risk, result.thresholds)] }}>{risk.toFixed(1)}</span>} />
        <Row k="Peak risk" v={`${hz.max_future_risk.toFixed(1)} at ${fmtHours(hz.time_to_peak_h)}`} />
        <Row k="High risk in" v={fmtHours(hz.time_to_high_risk_h)} />
        <Row k="Hours ≥ high" v={hz.duration_above_high_h.toFixed(2)} />
        <div className="pt-1"><RiskBadge category={categorize(risk, result.thresholds)} value={risk} /> <Tip text={TIPS.risk} /></div>
      </section>

      <div className="h-28">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={series} margin={{ top: 4, right: 4, left: -16, bottom: 0 }}>
            <CartesianGrid strokeOpacity={0.08} />
            <XAxis dataKey="t" tick={{ fontSize: 9 }} interval="preserveStartEnd" minTickGap={24} />
            <YAxis tick={{ fontSize: 9 }} domain={[0, 100]} />
            <Tooltip formatter={(v) => Number(v).toFixed(1)} />
            <ReferenceLine x={series[k]?.t} stroke="#c56d43" />
            <ReferenceLine y={result.thresholds.high} stroke="#c56d43" strokeDasharray="3 3" />
            <Line dataKey="risk" name="modelled risk" stroke="#752e32" dot={false} isAnimationActive={false} />
            {opt?.residual_risk && <Line dataKey="residual" name="after interventions" stroke="#a7b8e8" strokeDasharray="4 2" dot={false} isAnimationActive={false} />}
          </LineChart>
        </ResponsiveContainer>
      </div>

      <section>
        <div className="label-caps opacity-60 mb-1">Recommendation{opt ? ` (${opt.method})` : ""}</div>
        {!opt ? <div className="text-xs opacity-60">Run an optimiser to see recommendations.</div>
          : assigned.length === 0 ? <div className="text-xs opacity-70">No intervention selected for this segment.</div>
            : assigned.map((a) => (
              <div key={a.intervention} className="text-xs mb-2"><div className="font-medium">{a.intervention_label} · {fmtWindows(a.periods, opt.period_hours ?? 1)}</div><div className="opacity-70">{a.reason}</div></div>
            ))}
        <p className="text-[11px] opacity-55 mt-1">Recommendations only; nothing is physically deployed.</p>
      </section>
    </div>
  );
}
