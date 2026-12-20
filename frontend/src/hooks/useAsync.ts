import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../services/api";
import type { ResultsResponse, SimulationRecord } from "../types/api";

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const run = useCallback(() => {
    const n = ++seq.current;
    setLoading(true);
    setError(null);
    fn().then((d) => { if (n === seq.current) setData(d); })
      .catch((e) => { if (n === seq.current) setError(e); })
      .finally(() => { if (n === seq.current) setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { run(); }, [run]);
  return { data, error, loading, reload: run, setData };
}

const resultCache = new Map<string, ResultsResponse>();
export function invalidateResults(id: string) { resultCache.delete(id); }

/** Loads a completed simulation's full results (cached per session). */
export function useResults(simId: string | null) {
  const [data, setData] = useState<ResultsResponse | null>(simId ? resultCache.get(simId) ?? null : null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!simId) { setData(null); return; }
    const cached = resultCache.get(simId);
    if (cached) { setData(cached); setError(null); return; }
    let live = true;
    setLoading(true);
    setError(null);
    setData(null);
    api.results(simId).then((r) => { resultCache.set(simId, r); if (live) setData(r); })
      .catch((e) => { if (live) setError(e); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [simId]);
  const update = useCallback((r: ResultsResponse) => { if (simId) resultCache.set(simId, r); setData(r); }, [simId]);
  return { data, error, loading, update };
}

/** The user's completed simulations, newest first. */
export function useCompletedSimulations() {
  return useAsync(() => api.history({ status: "COMPLETED", page_size: 100 }).then((p) => p.items as SimulationRecord[]), []);
}

/** Polls a simulation until it leaves QUEUED/RUNNING. */
export function usePoll(simId: string | null, onDone: (s: SimulationRecord) => void) {
  const [sim, setSim] = useState<SimulationRecord | null>(null);
  const [error, setError] = useState<unknown>(null);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (!simId) { setSim(null); return; }
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    let delay = 400;
    const tick = async () => {
      try {
        const s = await api.simulation(simId);
        if (!live) return;
        setSim(s);
        if (s.status === "QUEUED" || s.status === "RUNNING") {
          delay = Math.min(2000, delay * 1.4);
          timer = setTimeout(tick, delay);
        } else done.current(s);
      } catch (e) { if (live) setError(e); }
    };
    tick();
    return () => { live = false; clearTimeout(timer); };
  }, [simId]);
  return { sim, error };
}
