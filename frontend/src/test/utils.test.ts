import { describe, expect, it } from "vitest";
import type { HazardRecord } from "../types/api";
import { activeInterventions, categorize, filterAndSortHazards, fmtVis, fmtWindows } from "../utils/risk";

const h = (id: string, now: number, ttl: number | null, peak = 50): HazardRecord & { risk_now: number } => ({
  segment_id: id, current_risk: now, max_future_risk: peak, time_to_peak_h: 1, time_to_high_risk_h: ttl, duration_above_high_h: 0,
  max_rate_of_increase_per_h: 0, visibility_trend_m_per_h: 0, min_visibility_m: 100, becomes_hazardous_later: false, risk_now: now,
});

describe("risk utilities", () => {
  it("categorises on the documented thresholds", () => {
    expect([0, 24.9, 25, 49.9, 50, 74.9, 75, 100].map((r) => categorize(r))).toEqual(
      ["Low", "Low", "Moderate", "Moderate", "High", "High", "Critical", "Critical"]);
  });
  it("filters by category and sorts with nulls last", () => {
    const rows = [h("S1", 10, null), h("S2", 60, 0), h("S3", 80, 0), h("S4", 30, 2)];
    expect(filterAndSortHazards(rows, "High", "current_risk", true).map((r) => r.segment_id)).toEqual(["S2"]);
    expect(filterAndSortHazards(rows, "All", "time_to_high_risk_h", false).map((r) => r.segment_id)).toEqual(["S2", "S3", "S4", "S1"]);
    expect(filterAndSortHazards(rows, "All", "current_risk", true)[0].segment_id).toBe("S3");
  });
  it("formats visibility and deployment windows", () => {
    expect(fmtVis(47)).toBe("47 m");
    expect(fmtVis(1500)).toBe("1.5 km");
    expect(fmtWindows([0, 1, 2, 5, 6], 1)).toBe("T+0–3, 5–7 h");
  });
  it("finds active interventions from a schedule", () => {
    const sched = { S1: [[0, "signage"], [1, "signage"], [1, "patrol"]] as [number, string][] };
    expect(activeInterventions(sched, "S1", 1.5, 1)).toEqual(["signage", "patrol"]);
    expect(activeInterventions(sched, "S1", 2.0, 1)).toEqual([]);
  });
});
