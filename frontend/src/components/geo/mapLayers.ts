import type { OptReport, SimulationResult } from "../../types/api";
import { activeInterventions, categorize, RISK_COLORS } from "../../utils/risk";
import { sampleAt, sampleScalar } from "../scene3d/geometry";

export type LayerKey = "roads" | "risk" | "predicted" | "fog" | "visibility" | "interventions" | "weather" | "region";

/** Plain wording for the User Portal; road network/region outlines stay on but are not offered as toggles. */
export const SIMPLE_LAYER_LABELS: Partial<Record<LayerKey, string>> = {
  risk: "Road safety (now)",
  predicted: "Road safety (worst expected)",
  visibility: "Estimated visibility",
  fog: "Fog",
  weather: "Weather",
  interventions: "Recommended safety measures",
};

export const LAYER_LABELS: Record<LayerKey, string> = {
  roads: "Road network",
  risk: "Risk (now)",
  predicted: "Predicted peak risk",
  fog: "Fog density",
  visibility: "Visibility",
  interventions: "Interventions",
  weather: "Current weather",
  region: "Selected region",
};

/** Colour of a segment for the active primary layer at a (fractional) frame. All values come from the result. */
export function segmentStyle(result: SimulationResult, i: number, frame: number, layer: "risk" | "predicted" | "visibility" | "roads") {
  if (layer === "predicted") {
    const r = result.hazard[i].max_future_risk;
    return { color: RISK_COLORS[categorize(r, result.thresholds)], value: r };
  }
  if (layer === "visibility") {
    const v = sampleAt(result.series.visibility_m, frame, i);
    return { color: visColor(v), value: v };
  }
  if (layer === "roads") return { color: "#1a3459", value: 0 };
  const r = sampleAt(result.series.risk, frame, i);
  return { color: RISK_COLORS[categorize(r, result.thresholds)], value: r };
}

export function visColor(v: number): string {
  if (v < 100) return "#752e32";
  if (v < 200) return "#d84d3e";
  if (v < 500) return "#c56d43";
  if (v < 1000) return "#d9b85c";
  if (v < 5000) return "#bfddf7";
  return "#397bc4";
}

export function fogOpacity(result: SimulationResult, i: number, frame: number): number {
  return Math.min(0.75, sampleAt(result.series.fog, frame, i) * 1.2);
}

export function interventionsAt(result: SimulationResult, opt: OptReport | null | undefined, segId: string, frame: number): string[] {
  if (!opt) return [];
  return activeInterventions(opt.schedule, segId, sampleScalar(result.times_h, frame), opt.period_hours);
}

export function segmentBounds(coords: [number, number][]): { north: number; south: number; east: number; west: number } {
  let n = -90, s = 90, e = -180, w = 180;
  for (const [la, lo] of coords) { n = Math.max(n, la); s = Math.min(s, la); e = Math.max(e, lo); w = Math.min(w, lo); }
  return { north: n, south: s, east: e, west: w };
}
