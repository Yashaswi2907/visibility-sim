import { X } from "lucide-react";
import { useMemo } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { usePlayback, useUi } from "../../store";
import type { OptReport, SimulationResult } from "../../types/api";
import { categorize, fmtHours, fmtVis, fmtWindows, RISK_COLORS } from "../../utils/risk";
import { RiskBadge, Readout } from "../common/ui";
import { sampleAt, sampleScalar } from "../scene3d/geometry";

export const TIPS = {
  visibility: "Modelled meteorological optical range from Koschmieder's law (V = 3.912 / extinction). An estimate, not a measurement.",
  risk: "Modelled hazard severity 0–100 combining visibility (65%), road condition (20%) and geometry (15%). Not an accident probability.",
  fog: "Simulated fog concentration from 0 (clear) to 1 (dense), produced by the graph-based formation/transport model.",
  dew: "Dew point from the Magnus approximation. Fog forms when air temperature approaches the dew point.",
  formation: "Fog formation driver S: humidity above the threshold × closeness of temperature to dew point.",
  exposure: "Risk exposure = road length (km) × modelled risk × hours. Lower is better.",
  timeToHigh: "Hours from the start of the run until modelled risk first reaches the High threshold.",
};

export default function SegmentPanel({ result, opt, onClose }: { result: SimulationResult; opt?: OptReport | null; onClose?: () => void }) {
  const selected = usePlayback((s) => s.selected);
  const frame = usePlayback((s) => s.frame);
  const technical = useUi((s) => s.technical);
  const i = result.network.segments.findIndex((s) => s.segment_id === selected);
  const seg = i >= 0 ? result.network.segments[i] : null;
  const series = useMemo(() => {
    if (i < 0) return [];
    return result.times_h.map((t, k) => ({
      t: +t.toFixed(2),
      visibility: result.series.visibility_m[k][i],
      risk: result.series.risk[k][i],
      residual: opt?.residual_risk ? opt.residual_risk[k][i] : undefined,
      fog: result.series.fog[k][i],
    }));
  }, [result, i, opt]);
  if (!seg) {
    return (
      <div className="p-5 text-sm opacity-70">
        <div className="label-caps mb-2">Segment inspector</div>
        Click a road in the 3D view (or a row in a table) to inspect its modelled conditions over time.
      </div>
    );
  }
  const at = (s: number[][]) => sampleAt(s, frame, i);
  const risk = at(result.series.risk);
  const cat = categorize(risk, result.thresholds);
  const hz = result.hazard.find((h) => h.segment_id === seg.segment_id)!;
  const assigned = (opt?.assignments ?? []).filter((a) => a.segment_id === seg.segment_id);
  const tNow = sampleScalar(result.times_h, frame);
  return (
    <div className="p-4 space-y-4 text-sm">
      <div className="flex items-start justify-between">
        <div>
          <div className="label-caps opacity-60">Segment</div>
          <div className="font-display text-2xl">{seg.segment_id}</div>
          <div className="text-xs opacity-65 capitalize">{seg.road_type.replace("_", " ")} · {seg.speed_kmh} km/h · {(seg.length_m / 1000).toFixed(2)} km · {(seg.elevation_m ?? 0).toFixed(0)} m</div>
        </div>
        {onClose && <button aria-label="Close inspector" onClick={onClose} className="opacity-60 hover:opacity-100"><X className="size-4" /></button>}
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <Readout label="Visibility" value={fmtVis(at(result.series.visibility_m))} tip={TIPS.visibility} />
        <Readout label="Risk" value={risk.toFixed(1)} tone={RISK_COLORS[cat]} tip={TIPS.risk} />
        <Readout label="Fog" value={at(result.series.fog).toFixed(3)} tip={TIPS.fog} />
        <Readout label="Temp" value={at(result.series.temperature_c).toFixed(1)} unit="°C" />
        <Readout label="Humidity" value={at(result.series.relative_humidity_pct).toFixed(1)} unit="%" />
        <Readout label="Dew point" value={at(result.series.dew_point_c).toFixed(1)} unit="°C" tip={TIPS.dew} />
        <Readout label="Wind" value={at(result.series.wind_speed_ms).toFixed(1)} unit="m/s" />
        <Readout label="Road wetness" value={at(result.series.road_wetness).toFixed(2)} />
        {technical && <>
          <Readout label="Formation S" value={at(result.series.formation_signal).toFixed(3)} tip={TIPS.formation} />
          <Readout label="H vis / road / geom" value={`${at(result.series.h_visibility).toFixed(2)} / ${at(result.series.h_road).toFixed(2)} / ${result.h_geometry[i].toFixed(2)}`} />
          <Readout label="Curvature" value={seg.curvature.toFixed(3)} />
          <Readout label="Grade" value={((seg.grade ?? 0) * 100).toFixed(1)} unit="%" />
        </>}
      </div>
      <div><RiskBadge category={cat} value={risk} /></div>

      <div>
        <div className="label-caps opacity-60 mb-1">Visibility over time (m)</div>
        <div className="h-28">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={series} margin={{ top: 4, right: 6, left: -12, bottom: 0 }}>
              <CartesianGrid stroke="currentColor" strokeOpacity={0.08} />
              <XAxis dataKey="t" tick={{ fontSize: 10 }} type="number" domain={["dataMin", "dataMax"]} />
              <YAxis tick={{ fontSize: 10 }} scale="log" domain={[30, 20000]} allowDataOverflow ticks={[50, 200, 1000, 5000, 20000]} />
              <Tooltip formatter={(v) => fmtVis(Number(v))} labelFormatter={(l) => `T+${l} h`} />
              <ReferenceLine x={+tNow.toFixed(2)} stroke="#c56d43" />
              <ReferenceLine y={result.thresholds.v_safe_m} stroke="#397bc4" strokeDasharray="3 3" />
              <Line dataKey="visibility" stroke="#397bc4" dot={false} strokeWidth={1.8} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div>
        <div className="label-caps opacity-60 mb-1">Risk over time</div>
        <div className="h-28">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={series} margin={{ top: 4, right: 6, left: -12, bottom: 0 }}>
              <CartesianGrid stroke="currentColor" strokeOpacity={0.08} />
              <XAxis dataKey="t" tick={{ fontSize: 10 }} type="number" domain={["dataMin", "dataMax"]} />
              <YAxis tick={{ fontSize: 10 }} domain={[0, 100]} />
              <Tooltip formatter={(v) => Number(v).toFixed(1)} labelFormatter={(l) => `T+${l} h`} />
              <ReferenceLine x={+tNow.toFixed(2)} stroke="#c56d43" />
              <ReferenceLine y={result.thresholds.high} stroke="#c56d43" strokeDasharray="3 3" />
              <Line dataKey="risk" name="modelled risk" stroke="#752e32" dot={false} strokeWidth={1.8} isAnimationActive={false} />
              {opt?.residual_risk && <Line dataKey="residual" name="after interventions" stroke="#a7b8e8" dot={false} strokeDasharray="4 2" isAnimationActive={false} />}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="border-t border-current/15 pt-3 grid grid-cols-2 gap-3">
        <Readout label="Peak risk" value={hz.max_future_risk.toFixed(1)} />
        <Readout label="Peak at" value={fmtHours(hz.time_to_peak_h)} />
        <Readout label="High risk in" value={fmtHours(hz.time_to_high_risk_h)} tip={TIPS.timeToHigh} />
        <Readout label="Hours ≥ high" value={hz.duration_above_high_h.toFixed(2)} />
        <Readout label="Min visibility" value={fmtVis(hz.min_visibility_m)} />
        <Readout label="Vis. trend" value={`${hz.visibility_trend_m_per_h >= 0 ? "+" : ""}${hz.visibility_trend_m_per_h.toFixed(0)}`} unit="m/h" />
      </div>
      {hz.becomes_hazardous_later && <div className="text-xs border-l-2 border-burnt pl-2">Currently below High; the model expects it to become hazardous later.</div>}

      <div className="border-t border-current/15 pt-3">
        <div className="label-caps opacity-60 mb-1">Assigned intervention{opt ? ` (${opt.method})` : ""}</div>
        {!opt ? <div className="text-xs opacity-60">Run an optimiser to see recommendations.</div>
          : assigned.length === 0 ? <div className="text-xs opacity-70">None selected for this segment.</div>
            : assigned.map((a) => (
              <div key={a.intervention} className="text-xs mb-2">
                <div className="font-medium">{a.intervention_label} · {fmtWindows(a.periods, opt.period_hours ?? 1)}</div>
                <div className="opacity-70">{a.reason}</div>
              </div>
            ))}
      </div>
    </div>
  );
}
