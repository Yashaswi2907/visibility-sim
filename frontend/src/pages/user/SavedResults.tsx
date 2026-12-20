import { FileDown, Mountain, Navigation, Snowflake } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Empty, ErrorBox, Loading, StatusPill } from "../../components/common/ui";
import { LEVEL_COLOR } from "../../components/route/RouteMap";
import { useAsync } from "../../hooks/useAsync";
import { api, downloadExport } from "../../services/api";
import { toast } from "../../store";
import type { Level, SimulationRecord } from "../../types/api";

type Kind = "all" | "route" | "place" | "practice";
const kindOf = (s: SimulationRecord): Exclude<Kind, "all"> => s.config.mode === "route" ? "route" : s.config.mode === "real" ? "place" : "practice";
const linkOf = (s: SimulationRecord) => kindOf(s) === "route" ? `/user/route?sim=${s.id}` : `/user/check?sim=${s.id}`;

export default function SavedResults({ embedded }: { embedded?: boolean } = {}) {
  const list = useAsync(() => api.history({ page_size: 100 }), []);
  const [k, setK] = useState<Kind>("all");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const items = useMemo(() => (list.data?.items ?? []).filter((s) => (k === "all" || kindOf(s) === k)
    && (!q.trim() || s.scenario_name.toLowerCase().includes(q.trim().toLowerCase()))), [list.data, k, q]);
  const dl = async (s: SimulationRecord) => {
    setBusy(s.id);
    try { await downloadExport(s.id, kindOf(s) === "route" ? "route_pdf" : "user_pdf"); toast.success("Report downloaded"); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Download failed"); } finally { setBusy(null); }
  };
  return (
    <div className={embedded ? "space-y-5" : "max-w-5xl mx-auto space-y-5"}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        {embedded ? (
          <label className="flex-1 min-w-[14rem] max-w-md"><span className="sr-only">Search journeys</span>
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by place, e.g. Shimla" className="field h-10 w-full px-3 text-sm" /></label>
        ) : <div><h1 className="font-display text-3xl md:text-4xl">Saved results</h1><p className="text-ink/60 mt-1">Every route comparison and road check you ran, with its report.</p></div>}
        <div className="flex bg-white rounded-full p-1 border border-ink/10" role="tablist" aria-label="Filter by type">
          {([["all", "All"], ["route", "Route comparisons"], ["place", "Road checks"], ["practice", "Practice (synthetic)"]] as [Kind, string][]).map(([v, l]) => (
            <button key={v} role="tab" aria-selected={k === v} onClick={() => setK(v)} className={`h-8 px-3 rounded-full text-sm ${k === v ? "bg-forest text-white" : ""}`}>{l}</button>))}
        </div>
      </div>
      {list.error ? <ErrorBox error={list.error} retry={list.reload} /> : list.loading ? <Loading /> : items.length === 0 ? (
        <Empty title="Nothing here yet" body="Find a route or check a place, and the result appears here."
          action={<Link to="/user/route" className="inline-flex h-11 px-5 items-center rounded-full bg-dawn text-white">Find safest route</Link>} />
      ) : (
        <ul className="space-y-2">
          {items.map((s) => {
            const kind = kindOf(s);
            const Icon = kind === "route" ? Navigation : kind === "place" ? Mountain : Snowflake;
            const sm = s.summary as { recommended?: string; recommended_level?: Level } | null;
            return (
              <li key={s.id} className="bg-white rounded-[16px] border border-ink/10 p-4 flex flex-wrap items-center gap-4">
                <span className="size-11 rounded-full bg-glacier/60 grid place-items-center"><Icon className="size-5 text-forest" /></span>
                <div className="flex-1 min-w-[14rem]">
                  <div className="font-semibold">{kind === "practice" ? `Practice: ${s.scenario_name}` : s.scenario_name.replace(/^Real-world · /, "")}</div>
                  <div className="text-xs text-ink/55 flex flex-wrap items-center gap-2 mt-0.5">
                    <StatusPill status={s.status} />
                    {new Date(s.created_at).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
                    {kind === "route" && sm?.recommended && <span className="flex items-center gap-1">· recommended {sm.recommended}{(sm as { recommended_score?: number }).recommended_score != null && ` (risk score ${Math.round((sm as { recommended_score: number }).recommended_score)})`}<span className="size-2 rounded-full" style={{ background: sm.recommended_level ? LEVEL_COLOR[sm.recommended_level] : "#999" }} /></span>}
                    {s.error && <span className="text-coral">· {s.error.slice(0, 90)}</span>}
                  </div>
                </div>
                {s.status === "COMPLETED" && <>
                  <Link to={linkOf(s)} className="h-10 px-4 rounded-full bg-forest text-white flex items-center">Open</Link>
                  <button onClick={() => dl(s)} disabled={busy === s.id} className="h-10 px-4 rounded-full border border-ink/20 flex items-center gap-2"><FileDown className="size-4" />{busy === s.id ? "…" : "Report"}</button>
                </>}
                {(s.status === "RUNNING" || s.status === "QUEUED") && <Link to={linkOf(s)} className="h-10 px-4 rounded-full border border-ink/20 flex items-center">View progress</Link>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
