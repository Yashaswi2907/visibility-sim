import { useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useCompletedSimulations } from "../../hooks/useAsync";
import { Empty, Loading } from "../common/ui";
import { friendlyName, useCurrentCheck } from "./simple";

/** Which completed check a page shows: ?sim=, else the most recent check, else the newest completed run. */
export function useChosenCheck() {
  const [params, setParams] = useSearchParams();
  const current = useCurrentCheck((s) => s.simId);
  const setCurrent = useCurrentCheck((s) => s.set);
  const list = useCompletedSimulations();
  const fromUrl = params.get("sim");
  const items = list.data ?? [];
  const simId = fromUrl ?? (current && items.some((s) => s.id === current) ? current : items[0]?.id ?? null);
  useEffect(() => { if (simId && simId !== current && list.data) setCurrent(simId); }, [simId, current, setCurrent, list.data]);
  return { simId, items, loading: list.loading, choose: (id: string) => setParams({ sim: id }) };
}

export function ResultPicker({ simId, items, choose }: ReturnType<typeof useChosenCheck>) {
  if (!items.length) return null;
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="opacity-65">Showing</span>
      <select value={simId ?? ""} onChange={(e) => choose(e.target.value)} className="field h-10 px-3 max-w-[22rem]">
        {items.map((s) => <option key={s.id} value={s.id}>{friendlyName(s)} · {new Date(s.completed_at ?? s.created_at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</option>)}
      </select>
    </label>
  );
}

export function NoChecksYet({ loading }: { loading: boolean }) {
  if (loading) return <Loading />;
  return <Empty title="No road checks yet" body="Check the road conditions for a place first. Your results will appear here."
    action={<Link to="/user/check" className="inline-flex h-11 px-5 items-center rounded-[4px] bg-burnt text-white">Check road conditions</Link>} />;
}
