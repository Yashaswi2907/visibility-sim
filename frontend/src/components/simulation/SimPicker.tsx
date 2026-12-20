import { useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useCompletedSimulations } from "../../hooks/useAsync";
import type { SimulationRecord } from "../../types/api";
import { fmtDate } from "../../utils/risk";
import { Empty, ErrorBox, Loading, Select } from "../common/ui";

/** Picks a completed simulation (URL ?sim=…, default newest). Renders the empty state when none exist. */
export function useSelectedSim() {
  const [params, setParams] = useSearchParams();
  const sims = useCompletedSimulations();
  const fromUrl = params.get("sim");
  const items = sims.data ?? [];
  const id = fromUrl && items.some((s) => s.id === fromUrl) ? fromUrl : items[0]?.id ?? null;
  useEffect(() => {
    if (id && id !== fromUrl) setParams((p) => { p.set("sim", id); return p; }, { replace: true });
  }, [id, fromUrl, setParams]);
  const choose = (v: string) => setParams((p) => { p.set("sim", v); return p; });
  return { id, items, loading: sims.loading, error: sims.error, reload: sims.reload, choose };
}

export function SimPicker({ sel }: { sel: ReturnType<typeof useSelectedSim> }) {
  if (!sel.items.length) return null;
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="label-caps opacity-60">Simulation</span>
      <Select value={sel.id ?? ""} onChange={(e) => sel.choose(e.target.value)} className="w-80" aria-label="Choose simulation">
        {sel.items.map((s: SimulationRecord) => (
          <option key={s.id} value={s.id}>{s.config.mode === "real" ? "REAL · " : "SYN · "}{s.scenario_name} · {fmtDate(s.completed_at)}</option>
        ))}
      </Select>
    </label>
  );
}

export function SimGate({ sel, children }: { sel: ReturnType<typeof useSelectedSim>; children: React.ReactNode }) {
  if (sel.loading) return <Loading label="Loading simulations" />;
  if (sel.error) return <ErrorBox error={sel.error} retry={sel.reload} />;
  if (!sel.items.length)
    return <Empty title="No completed simulations yet" body="Run a scenario in the Simulation Workspace; its results will appear here."
      action={<Link to="/user/simulation" className="inline-flex h-10 items-center px-4 bg-forest text-ivory rounded-[3px]">Start a simulation</Link>} />;
  return <>{children}</>;
}
