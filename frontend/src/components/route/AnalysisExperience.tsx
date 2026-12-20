/** The waiting experience: a 3D winter road behind real, backend-reported stages and counts. Stages advance only
 * when the worker reports them; there are no invented percentages. */
import { AnimatePresence, motion } from "framer-motion";
import { Check, CircleX, Lightbulb, Loader2, RotateCcw, Sparkles } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { api } from "../../services/api";
import { useUi } from "../../store";
import type { RouteProgress } from "../../types/api";

const WinterScene = lazy(() => import("./WinterScene"));

const TIPS = [
  { k: "Did you know?", t: "Fog makes it harder to judge distance and speed, so hazards appear closer than they seem." },
  { k: "Winter travel insight", t: "Visibility can change a lot between nearby road sections, especially near rivers, fields and valleys." },
  { k: "Understanding your route", t: "We check each section at the time you would reach it, not just at departure." },
  { k: "Safety tip", t: "In fog, use low beams. High beams reflect off the fog and reduce what you can see." },
  { k: "Safety tip", t: "Keep a bigger gap to the vehicle ahead when visibility drops." },
  { k: "Did you know?", t: "Radiation fog usually forms on clear, calm nights and often clears a few hours after sunrise." },
];

export default function AnalysisExperience({ simId, title, onDone, onRetry }: { simId: string; title: string; onDone: () => void; onRetry: () => void }) {
  const [p, setP] = useState<RouteProgress | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tip, setTip] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [cancelling, setCancelling] = useState(false);
  const started = useRef(Date.now());
  const reduced = useUi((s) => s.reducedMotion);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    let live = true;
    let t: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const r = await api.routes.progress(simId);
        if (!live) return;
        setP(r);
        if (r.status === "COMPLETED") { setTimeout(() => live && doneRef.current(), reduced ? 0 : 700); return; }
        if (r.status === "FAILED" || r.status === "CANCELLED") return;
      } catch (e) { if (live) setErr(e instanceof Error ? e.message : "Lost contact with the server"); }
      t = setTimeout(tick, 1200);
    };
    tick();
    const tt = setInterval(() => setTip((x) => (x + 1) % TIPS.length), 8000);
    const te = setInterval(() => setElapsed(Math.round((Date.now() - started.current) / 1000)), 1000);
    return () => { live = false; clearTimeout(t); clearInterval(tt); clearInterval(te); };
  }, [simId, reduced]);

  const stages = p?.stages ?? ["Finding available routes", "Collecting weather information", "Examining road conditions",
    "Estimating fog and visibility", "Comparing winter-related risks", "Preparing your recommendation"];
  const failed = p?.status === "FAILED" || p?.status === "CANCELLED";
  const done = p?.status === "COMPLETED";
  const stage = done ? stages.length : p?.stage ?? (p?.status === "RUNNING" ? 0 : -1);
  const d = p?.detail ?? {};
  const cancel = async () => {
    setCancelling(true);
    try { await api.routes.cancel(simId); } catch { /* status poll shows the outcome */ } finally { setCancelling(false); }
  };
  const facts: [string, string | number | undefined][] = [
    ["Routes found", d.routes_found], ["Road segments", d.segments], ["Weather points", d.weather_points],
    ["Segments evaluated", d.segments_evaluated], ["Elevation data", d.elevation],
  ];

  return (
    <div className="relative overflow-hidden rounded-[22px] bg-night text-white min-h-[560px] lg:min-h-[640px]">
      <Suspense fallback={null}><WinterScene className="absolute inset-0 opacity-90" dense /></Suspense>
      <div className="absolute inset-0 bg-gradient-to-r from-[#0b1b2e]/95 via-[#0b1b2e]/70 to-transparent" />
      <div className="relative grid lg:grid-cols-[minmax(0,560px)_1fr] gap-8 p-6 md:p-10">
        <div>
          <div className="text-mint text-sm font-medium flex items-center gap-2"><Sparkles className="size-4" />{title}</div>
          <h1 className="font-display text-3xl md:text-[2.6rem] leading-tight mt-2">
            {done ? "Your route analysis is ready." : failed ? (p?.status === "CANCELLED" ? "Analysis cancelled" : "The analysis could not finish") : "Preparing your winter-safe journey…"}
          </h1>
          <p className="text-white/75 mt-2">Checking weather, road conditions and estimated visibility along your route.</p>

          <ol className="mt-7 space-y-3" aria-live="polite">
            {stages.map((s, i) => {
              const isDone = i < stage;
              const active = i === stage && !failed && !done;
              return (
                <motion.li key={s} initial={false} animate={{ opacity: isDone || active ? 1 : 0.45 }} className="flex items-center gap-3">
                  <span className={`size-8 rounded-full grid place-items-center shrink-0 ${isDone ? "bg-turquoise text-forest" : active ? "ring-2 ring-mint" : failed && i === stage ? "bg-coral" : "ring-1 ring-white/25"}`}>
                    {isDone ? <Check className="size-4" /> : active ? <Loader2 className="size-4 animate-spin text-mint" /> : failed && i === stage ? <CircleX className="size-4" /> : <span className="text-xs">{i + 1}</span>}
                  </span>
                  <span className={active ? "font-semibold" : ""}>{s}</span>
                </motion.li>
              );
            })}
          </ol>

          {!failed && (
            <div className="mt-6 text-sm text-white/70 flex flex-wrap items-center gap-x-4 gap-y-2">
              <span>{p === null ? "Connecting…" : p.status === "QUEUED" ? "Waiting for a worker to start…" : d.message ?? (done ? "Done" : "Working")} · {elapsed}s</span>
              {!done && <button onClick={cancel} disabled={cancelling} className="underline underline-offset-4 hover:text-white">Cancel</button>}
            </div>
          )}
          {failed && (
            <div className="mt-6 space-y-3">
              <p className="bg-coral/20 border-l-4 border-coral px-3 py-2 rounded text-sm">{p?.error ?? "Something went wrong."}</p>
              <p className="text-sm text-white/70">If a data service was busy, wait a minute and try again. Very long journeys may need a closer destination.</p>
              <button onClick={onRetry} className="h-11 px-5 rounded-full bg-white text-forest font-medium flex items-center gap-2"><RotateCcw className="size-4" />Try again</button>
            </div>
          )}
          {err && !failed && <p className="mt-3 text-xs text-coral">{err}</p>}
        </div>

        <div className="lg:self-end space-y-4 lg:pl-8">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-w-xl">
            {facts.filter(([, v]) => v != null).map(([k, v]) => (
              <motion.div key={k} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="rounded-[14px] bg-white/10 backdrop-blur border border-white/15 px-4 py-3">
                <div className="text-[11px] uppercase tracking-wider text-white/60">{k}</div>
                <div className="font-display text-2xl tabular-nums">{v}</div>
              </motion.div>
            ))}
          </div>
          {d.route_km && <p className="text-xs text-white/60">Route lengths from the routing service: {d.route_km.map((k) => `${k} km`).join(" · ")}</p>}
          <AnimatePresence mode="wait">
            <motion.div key={tip} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
              className="max-w-md rounded-[14px] bg-white/10 backdrop-blur border border-white/15 p-4">
              <div className="flex items-center gap-2 text-sunrise text-xs font-semibold uppercase tracking-wider"><Lightbulb className="size-4" />{TIPS[tip].k}</div>
              <p className="mt-1.5 text-[15px] text-white/90">{TIPS[tip].t}</p>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
