import type { HazardRecord, RiskCategory, Thresholds } from "../types/api";

export const DEFAULT_THRESHOLDS: Thresholds = { v_safe_m: 1000, v_min_m: 50, moderate: 25, high: 50, critical: 75 };

export const RISK_COLORS: Record<RiskCategory, string> = {
  Low: "#8fc3a5",
  Moderate: "#d9b85c",
  High: "#c56d43",
  Critical: "#d84d3e",
};

export const CATEGORIES: RiskCategory[] = ["Low", "Moderate", "High", "Critical"];

export function categorize(risk: number, th: Thresholds = DEFAULT_THRESHOLDS): RiskCategory {
  if (risk >= th.critical) return "Critical";
  if (risk >= th.high) return "High";
  if (risk >= th.moderate) return "Moderate";
  return "Low";
}

export function riskColor(risk: number, th: Thresholds = DEFAULT_THRESHOLDS): string {
  return RISK_COLORS[categorize(risk, th)];
}

export type HazardFilter = "All" | RiskCategory;
export type HazardSortKey = keyof Pick<HazardRecord, "segment_id" | "current_risk" | "max_future_risk" | "time_to_high_risk_h" | "min_visibility_m" | "duration_above_high_h">;

/** Filter by category of the risk at the selected time and sort. Nulls sort last. */
export function filterAndSortHazards(rows: (HazardRecord & { risk_now: number })[], filter: HazardFilter, sortKey: HazardSortKey,
  desc: boolean, th: Thresholds = DEFAULT_THRESHOLDS) {
  const f = filter === "All" ? rows : rows.filter((r) => categorize(r.risk_now, th) === filter);
  return [...f].sort((a, b) => {
    const av = a[sortKey], bv = b[sortKey];
    if (av === null && bv === null) return 0;
    if (av === null) return 1;
    if (bv === null) return -1;
    const c = typeof av === "string" ? av.localeCompare(bv as string) : (av as number) - (bv as number);
    return desc ? -c : c;
  });
}

export function fmtVis(m: number): string {
  if (!Number.isFinite(m)) return "—";
  return m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km` : `${Math.round(m)} m`;
}

export function fmtHours(h: number | null | undefined): string {
  if (h === null || h === undefined) return "—";
  if (h === 0) return "now";
  const hh = Math.floor(h);
  const mm = Math.round((h - hh) * 60);
  return hh ? `${hh} h ${mm.toString().padStart(2, "0")} m` : `${mm} min`;
}

export function fmtNum(v: number | null | undefined, d = 1): string {
  return v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toFixed(d);
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString(undefined, { year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function fmtBytes(b: number | null | undefined): string {
  if (b === null || b === undefined) return "unavailable";
  if (b < 1024) return `${b} B`;
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1024 ** 2).toFixed(1)} MB`;
}

export const INTERVENTION_COLORS: Record<string, string> = {
  signage: "#d9b85c",
  speed_reduction: "#7fe3f0",
  patrol: "#eef7fb",
};

export const INTERVENTION_SHORT: Record<string, string> = {
  signage: "Signage",
  speed_reduction: "Speed limit",
  patrol: "Patrol",
};

/** Intervention(s) active on a segment at a given time (hours) from an optimisation schedule. */
export function activeInterventions(schedule: Record<string, [number, string][]> | undefined, segId: string, tHours: number,
  periodHours: number | undefined): string[] {
  if (!schedule || !periodHours) return [];
  const p = Math.floor(tHours / periodHours + 1e-9);
  return (schedule[segId] ?? []).filter(([pp]) => pp === p).map(([, k]) => k);
}

/** "T+0–2, 4–6 h" from decision periods (handles non-contiguous deployments). */
export function fmtWindows(periods: number[], periodHours: number): string {
  const sorted = [...periods].sort((a, b) => a - b);
  const runs: [number, number][] = [];
  for (const p of sorted) {
    const last = runs[runs.length - 1];
    if (last && p === last[1] + 1) last[1] = p; else runs.push([p, p]);
  }
  const h = (x: number) => +(x * periodHours).toFixed(2);
  return "T+" + runs.map(([a, b]) => `${h(a)}–${h(b + 1)}`).join(", ") + " h";
}
