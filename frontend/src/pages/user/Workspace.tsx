import { Loader2, Play, RotateCcw } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Button, ErrorBox, Field, Input, Segmented, Select, StatusPill, Tip } from "../../components/common/ui";
import { sampleAt } from "../../components/scene3d/geometry";
import SegmentPanel, { TIPS } from "../../components/simulation/SegmentPanel";
import Timeline from "../../components/timeline/Timeline";
import { useAsync, usePoll, useResults } from "../../hooks/useAsync";
import { api } from "../../services/api";
import { SourceTag } from "../../components/geo/RealPanels";
import { toast, usePlayback } from "../../store";
import type { OptimizerChoice, SimulationResult } from "../../types/api";
import { fmtVis } from "../../utils/risk";

const RoadScene = lazy(() => import("../../components/scene3d/RoadScene"));
const RealWorldWorkspace = lazy(() => import("./RealWorldWorkspace"));

function Telemetry({ result }: { result: SimulationResult }) {
  const frame = usePlayback((s) => s.frame);
  const n = result.network.segments.length;
  let t = 0, rh = 0, fog = 0, vmin = Infinity, high = 0;
  for (let i = 0; i < n; i++) {
    t += sampleAt(result.series.temperature_c, frame, i);
    rh += sampleAt(result.series.relative_humidity_pct, frame, i);
    fog += sampleAt(result.series.fog, frame, i);
    vmin = Math.min(vmin, sampleAt(result.series.visibility_m, frame, i));
    if (sampleAt(result.series.risk, frame, i) >= result.thresholds.high) high++;
  }
  const cells: [string, string, string?][] = [
    ["Mean temp", `${(t / n).toFixed(1)} °C`],
    ["Mean RH", `${(rh / n).toFixed(1)} %`],
    ["Mean fog", (fog / n).toFixed(3), TIPS.fog],
    ["Lowest visibility", fmtVis(vmin), TIPS.visibility],
    ["Segments ≥ High", `${high} / ${n}`, TIPS.risk],
  ];
  return (
    <div className="flex flex-wrap gap-x-8 gap-y-2">
      {cells.map(([k, v, tip]) => (
        <div key={k}><div className="label-caps opacity-55 flex items-center gap-1">{k}{tip && <Tip text={tip} />}</div><div className="font-mono text-sm">{v}</div></div>
      ))}
    </div>
  );
}

function SyntheticWorkspace() {
  const [params, setParams] = useSearchParams();
  const simId = params.get("sim");
  const scenarios = useAsync(() => api.scenarios(), []);
  const [form, setForm] = useState({ scenario_id: "moving-fog-front", duration_h: 8, time_step_min: 10, seed: 42, resource_budget: 40, optimizer: "both" as OptimizerChoice });
  const [submitting, setSubmitting] = useState(false);
  const [submitErr, setSubmitErr] = useState<unknown>(null);
  const [pending, setPending] = useState<string | null>(params.get("pending"));
  const [overlay, setOverlay] = useState<"milp" | "greedy" | "off">("milp");
  const { sim: polled, error: pollErr } = usePoll(pending, (s) => {
    if (s.status === "COMPLETED") { toast.success("Simulation completed"); setParams({ mode: "synthetic", sim: s.id }); }
    else toast.error(`Simulation ${s.status.toLowerCase()}: ${s.error ?? "no details"}`);
    setPending(null);
  });
  const results = useResults(simId);
  const setSteps = usePlayback((s) => s.setSteps);
  const select = usePlayback((s) => s.select);
  const result = results.data?.result ?? null;
  useEffect(() => { if (result) { setSteps(result.times_h.length); select(null, false); } }, [result, setSteps, select]);

  // apply a chosen scenario's own defaults
  const chosen = scenarios.data?.items.find((s) => s.id === form.scenario_id);
  useEffect(() => {
    if (chosen) setForm((f) => ({ ...f, duration_h: chosen.duration_h, time_step_min: chosen.time_step_min }));
  }, [chosen]);

  const opt = useMemo(() => {
    if (!results.data || overlay === "off") return null;
    const r = results.data.optimization.runs[overlay];
    return r && r.assignments ? r : null;
  }, [results.data, overlay]);

  const start = async () => {
    if (!form.scenario_id) { setSubmitErr(new Error("Choose a scenario first.")); return; }
    setSubmitting(true); setSubmitErr(null);
    try {
      const s = await api.submit({ ...form });
      setPending(s.id);
      toast.info("Simulation queued");
    } catch (e) { setSubmitErr(e); } finally { setSubmitting(false); }
  };
  const resetAll = () => { setParams({ mode: "synthetic" }); usePlayback.getState().setSteps(0); select(null, false); };
  const status = pending ? polled?.status ?? "QUEUED" : results.loading ? "LOADING" : result ? "COMPLETED" : "IDLE";
  const num = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: Number(e.target.value) });

  return (
    <div className="-mx-5 md:-mx-8 -my-7 grid lg:grid-cols-[290px_1fr] xl:grid-cols-[290px_1fr_330px] lg:h-[calc(100vh-4rem)]">
      {/* control panel */}
      <aside className="border-r border-ink/10 overflow-y-auto p-5 space-y-4 bg-paper">
        <div>
          <div className="label-caps opacity-55 flex items-center gap-1.5">Synthetic lab <SourceTag kind="SYNTHETIC" /></div>
          <h1 className="font-display text-2xl mt-1">Configure run</h1>
          <p className="text-[11px] opacity-60 mt-1">SYNTHETIC SIMULATION: generated road network and weather for controlled, reproducible experiments.</p>
        </div>
        <Field label="Scenario">
          <Select value={form.scenario_id} onChange={(e) => setForm({ ...form, scenario_id: e.target.value })} disabled={!scenarios.data}>
            {scenarios.data?.items.map((s) => <option key={s.id} value={s.id}>{s.name}{s.kind === "private" ? " (mine)" : ""}</option>)}
          </Select>
        </Field>
        {chosen && <p className="text-xs opacity-65 -mt-2 leading-relaxed">{chosen.description}</p>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Duration (h)"><Input type="number" min={1} max={48} value={form.duration_h} onChange={num("duration_h")} /></Field>
          <Field label="Step (min)" tip="Length of one simulation time step. Smaller steps = finer timeline."><Input type="number" min={2} max={60} value={form.time_step_min} onChange={num("time_step_min")} /></Field>
          <Field label="Random seed" tip="Same seed + same settings reproduce identical results."><Input type="number" min={0} value={form.seed} onChange={num("seed")} /></Field>
          <Field label="Budget (units)" tip="Total resource units for interventions over the whole run. Signage 1/h, speed reduction 2/h, patrol 4/h."><Input type="number" min={0} value={form.resource_budget} onChange={num("resource_budget")} /></Field>
        </div>
        <Field label="Optimizer">
          <Select value={form.optimizer} onChange={(e) => setForm({ ...form, optimizer: e.target.value as OptimizerChoice })}>
            <option value="both">Greedy + MILP</option><option value="milp">MILP only</option><option value="greedy">Greedy only</option><option value="none">No intervention</option>
          </Select>
        </Field>
        <div className="flex gap-2">
          <Button variant="signal" onClick={start} busy={submitting || !!pending} className="flex-1"><Play className="size-4" />Start</Button>
          <Button variant="secondary" onClick={resetAll} title="Clear the loaded run"><RotateCcw className="size-4" />Reset</Button>
        </div>
        {submitErr !== null && <ErrorBox error={submitErr} />}
        {pollErr !== null && <ErrorBox error={pollErr} />}
        <div className="border-t border-ink/10 pt-4 text-xs space-y-1.5">
          <div className="flex items-center justify-between"><span className="label-caps opacity-55">Job status</span>{status === "IDLE" ? <span className="font-mono opacity-50">idle</span> : status === "LOADING" ? <span className="font-mono">loading…</span> : <StatusPill status={status} />}</div>
          {pending && <div className="flex items-center gap-2 opacity-70"><Loader2 className="size-3.5 animate-spin" />{polled?.status === "RUNNING" ? "Engine running: weather → fog → risk → optimiser" : "Waiting for the worker"}</div>}
          {results.data && <>
            <div className="font-mono opacity-60 break-all">{results.data.simulation.id}</div>
            <div className="opacity-60">executed in {results.data.simulation.execution_env?.toUpperCase()} mode · engine {result?.summary.runtime_s.toFixed(3)} s</div>
          </>}
          <p className="opacity-55 pt-1">The job is computed server-side in one pass; Play / Pause / Resume control playback of the computed time steps.</p>
        </div>
        {results.data && (
          <div className="border-t border-ink/10 pt-4 space-y-2">
            <div className="label-caps opacity-55">Intervention overlay</div>
            <Segmented label="Intervention overlay" value={overlay} onChange={setOverlay}
              options={[{ value: "milp", label: "MILP" }, { value: "greedy", label: "Greedy" }, { value: "off", label: "Off" }]} />
            {overlay !== "off" && !results.data.optimization.runs[overlay] && <p className="text-xs opacity-60">No {overlay} run for this simulation. <Link className="underline" to={`/user/optimization?sim=${simId}`}>Run it</Link></p>}
            <div className="flex flex-wrap gap-3 text-xs pt-1">
              <Link className="underline" to={`/user/hazards?sim=${simId}`}>Hazards</Link>
              <Link className="underline" to={`/user/optimization?sim=${simId}`}>Optimization</Link>
              <Link className="underline" to={`/user/reports?sim=${simId}`}>Reports</Link>
            </div>
          </div>
        )}
      </aside>

      {/* viewport */}
      <section className="flex flex-col min-h-[560px] bg-forest text-ivory">
        <div className="relative flex-1 min-h-[420px]">
          {result ? (
            <Suspense fallback={<div className="h-full grid place-items-center font-mono text-sm opacity-60">loading 3D engine…</div>}>
              <div className="absolute inset-0"><RoadScene result={result} optimization={opt} className="h-full w-full" /></div>
            </Suspense>
          ) : (
            <div className="absolute inset-0 grid place-items-center carto-grid-dark p-8 text-center">
              {results.error ? <div className="max-w-md text-ink"><ErrorBox error={results.error} /></div> : (
                <div className="max-w-md">
                  <div className="font-display text-3xl">{pending ? "Simulating…" : results.loading ? "Loading results…" : "No run loaded"}</div>
                  <p className="text-ivory/60 text-sm mt-3">{pending ? "The road network, weather, fog, visibility, risk and optimiser are being computed." : "Choose a scenario and press Start. The 3D road network appears here with fog and risk computed by the engine."}</p>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="border-t border-ivory/10 px-5 py-3 space-y-3 bg-forest">
          <Timeline times={result?.times_h ?? [0]} disabled={!result} />
          {result && <Telemetry result={result} />}
        </div>
      </section>

      {/* inspector */}
      <aside className="border-l border-ink/10 overflow-y-auto bg-paper xl:block">
        {result ? <SegmentPanel result={result} opt={opt} onClose={() => select(null, false)} /> : <div className="p-5 text-sm opacity-60">The segment inspector becomes available once a run is loaded.</div>}
      </aside>
    </div>
  );
}

/** Simulation Workspace: Real-world mode (primary) and Synthetic Lab, selected by ?mode=. */
export default function Workspace() {
  const [params, setParams] = useSearchParams();
  const mode = params.get("mode") === "synthetic" ? "synthetic" : "real";
  const sim = params.get("sim");
  const explicit = params.get("mode");
  useEffect(() => {
    if (!sim || explicit) return;
    api.simulation(sim).then((s) => setParams({ mode: s.config.mode === "real" ? "real" : "synthetic", sim }, { replace: true }))
      .catch(() => setParams({ mode: "real" }, { replace: true }));
  }, [sim, explicit, setParams]);
  if (sim && !explicit) return <div className="p-8 font-mono text-sm opacity-60">opening simulation…</div>;
  return (
    <div className="-mx-5 md:-mx-8 -mt-7">
      <div className="flex items-center gap-3 px-5 md:px-8 h-11 border-b border-ink/10 bg-paper">
        <span className="label-caps opacity-55">Simulation workspace</span>
        <div role="tablist" aria-label="Simulation mode" className="flex gap-1">
          {([["real", "Real-world"], ["synthetic", "Synthetic lab"]] as const).map(([m, label]) => (
            <button key={m} role="tab" aria-selected={mode === m} onClick={() => setParams({ mode: m })}
              className={`h-8 px-3 text-sm rounded-[3px] ${mode === m ? "bg-forest text-ivory" : "hover:bg-ink/5"}`}>{label}</button>
          ))}
        </div>
      </div>
      <div className="mx-5 md:mx-8 mt-7">
        <Suspense fallback={<div className="p-8 font-mono text-sm opacity-60">loading…</div>}>
          {mode === "real" ? <RealWorldWorkspace key="real" /> : <SyntheticWorkspace key="synthetic" />}
        </Suspense>
      </div>
    </div>
  );
}
