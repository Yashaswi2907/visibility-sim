import { useState } from "react";
import { useUi } from "../../store";
import type { ScenarioParams } from "../../types/api";
import { Field, Input, Tip } from "../common/ui";

interface P { key: keyof ScenarioParams; label: string; min: number; max: number; step: number; unit?: string; tip?: string; adv?: boolean }

export const PARAM_FIELDS: P[] = [
  { key: "base_temp_c", label: "Temperature", min: -30, max: 15, step: 0.5, unit: "°C", tip: "Baseline air temperature at 200 m elevation." },
  { key: "temp_trend_c_per_h", label: "Temperature trend", min: -3, max: 3, step: 0.05, unit: "°C/h", tip: "Warming (+) or cooling (−) per hour." },
  { key: "base_rh_pct", label: "Relative humidity", min: 20, max: 100, step: 0.5, unit: "%", tip: "Baseline relative humidity in percent." },
  { key: "rh_trend_pct_per_h", label: "Humidity trend", min: -10, max: 10, step: 0.1, unit: "%/h" },
  { key: "wind_speed_ms", label: "Wind speed", min: 0, max: 20, step: 0.1, unit: "m/s" },
  { key: "wind_dir_deg", label: "Wind direction (from)", min: 0, max: 359, step: 1, unit: "°", tip: "Meteorological convention: 270 = wind from the west, pushing fog east." },
  { key: "initial_fog", label: "Initial fog", min: 0, max: 1, step: 0.01, tip: "Peak fog concentration (0–1) at the start." },
  { key: "formation_strength", label: "Fog formation strength", min: 0, max: 5, step: 0.05, unit: "/h", tip: "a: how fast fog forms when the formation driver is active." },
  { key: "dissipation_rate", label: "Fog dissipation", min: 0, max: 5, step: 0.01, unit: "/h", tip: "λ: fraction of fog lost per hour." },
  { key: "network_size", label: "Road network size", min: 6, max: 30, step: 1, unit: "segments" },
  { key: "elevation_variation_m", label: "Elevation variation", min: 0, max: 1200, step: 10, unit: "m" },
  { key: "diffusion_coeff", label: "Diffusion D", min: 0, max: 5, step: 0.05, unit: "/h", adv: true },
  { key: "advection_coupling", label: "Advection coupling", min: 0, max: 1, step: 0.01, adv: true, tip: "Fraction of wind speed at which the fog bank moves." },
  { key: "wind_variability", label: "Wind variability", min: 0, max: 1, step: 0.05, adv: true },
  { key: "temp_diurnal_amp_c", label: "Diurnal amplitude", min: 0, max: 10, step: 0.1, unit: "°C", adv: true },
  { key: "lapse_rate_c_per_km", label: "Lapse rate", min: -12, max: 0, step: 0.1, unit: "°C/km", adv: true },
  { key: "rh_threshold_pct", label: "RH₀ threshold", min: 50, max: 99, step: 0.5, unit: "%", adv: true },
  { key: "tau_c", label: "τ sensitivity", min: 0.1, max: 10, step: 0.1, unit: "°C", adv: true },
  { key: "initial_fog_radius", label: "Initial fog radius", min: 0.05, max: 2, step: 0.01, adv: true },
  { key: "curvature_bias", label: "Curvature bias", min: 0, max: 0.6, step: 0.01, adv: true },
  { key: "road_wetness_base", label: "Road wetness", min: 0, max: 1, step: 0.01, adv: true },
];

export function ParamsEditor({ value, onChange }: { value: ScenarioParams; onChange: (p: ScenarioParams) => void }) {
  const technical = useUi((s) => s.technical);
  const [showAdv, setShowAdv] = useState(technical);
  const fields = PARAM_FIELDS.filter((f) => !f.adv || showAdv);
  return (
    <div>
      <div className="grid sm:grid-cols-2 gap-x-6 gap-y-4">
        {fields.map((f) => {
          const v = value[f.key] as number;
          return (
            <div key={f.key}>
              <div className="flex items-center justify-between">
                <span className="label-caps opacity-60 flex items-center gap-1">{f.label}{f.tip && <Tip text={f.tip} />}</span>
                <span className="font-mono text-xs">{v}{f.unit ? ` ${f.unit}` : ""}</span>
              </div>
              <input type="range" className="w-full" min={f.min} max={f.max} step={f.step} value={v} aria-label={f.label}
                onChange={(e) => onChange({ ...value, [f.key]: Number(e.target.value) })} />
            </div>
          );
        })}
        {showAdv && (
          <Field label="Initial fog centre (x, y fraction)">
            <div className="flex gap-2">
              {[0, 1].map((k) => (
                <Input key={k} type="number" min={0} max={1} step={0.05} value={value.initial_fog_center[k]}
                  onChange={(e) => { const c = [...value.initial_fog_center] as [number, number]; c[k] = Number(e.target.value); onChange({ ...value, initial_fog_center: c }); }} />
              ))}
            </div>
          </Field>
        )}
      </div>
      <button type="button" className="mt-4 text-xs underline" onClick={() => setShowAdv(!showAdv)}>{showAdv ? "Hide" : "Show"} advanced model parameters</button>
    </div>
  );
}
