import { Eye, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button, ConfirmDialog, Empty, ErrorBox, Field, Input, Loading, Modal, PageHeader, Pager, Readout, Select, StatusPill } from "../../components/common/ui";
import { ParamsEditor } from "../../components/simulation/ScenarioEditor";
import { useAsync } from "../../hooks/useAsync";
import { api, type OptStats } from "../../services/api";
import { PasswordForm, ProfileFacts, SignInMethods } from "../user/ReportsProfile";
import { toast, useAuth } from "../../store";
import type { Scenario, ScenarioParams, SystemConfig } from "../../types/api";
import { fmtDate, fmtNum, RISK_COLORS } from "../../utils/risk";
import { DARK_TICK } from "./AdminCore";

const TT = { contentStyle: { background: "#ffffff", border: "1px solid #a9c8e9", borderRadius: 8, color: "#102747", fontSize: 12 }, labelStyle: { color: "#102747", fontWeight: 600 } };

// ------------------------------------------------------------------ scenarios
interface Draft { id?: string; name: string; description: string; params: ScenarioParams; duration_h: number; time_step_min: number; published: boolean }

export function AdminScenarios() {
  const list = useAsync(() => api.admin.scenarios(), []);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [inspect, setInspect] = useState<Scenario | null>(null);
  const [del, setDel] = useState<Scenario | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);

  const save = async () => {
    if (!draft) return;
    setBusy(true); setErr(null);
    try {
      const body = { name: draft.name, description: draft.description, params: draft.params, duration_h: draft.duration_h, time_step_min: draft.time_step_min, published: draft.published };
      if (draft.id) await api.admin.updateScenario(draft.id, body); else await api.admin.createScenario(body);
      toast.success("System scenario saved"); setDraft(null); list.reload();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const publish = async (s: Scenario) => {
    try { await api.admin.updateScenario(s.id, { published: !s.published }); toast.success(s.published ? "Unpublished" : "Published"); list.reload(); }
    catch (e) { toast.error((e as Error).message); }
  };
  const doDelete = async () => {
    if (!del) return;
    setBusy(true);
    try { await api.admin.deleteScenario(del.id); toast.success("Scenario deleted"); setDel(null); list.reload(); }
    catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  const base = list.data?.items[0];
  return (
    <div className="max-w-7xl">
      <PageHeader kicker="Scenario management" title="System scenarios" sub={list.data ? `Users also own ${list.data.private_scenario_count} private scenario(s); those stay private and are not editable here.` : undefined}>
        <Button variant="admin" disabled={!base} onClick={() => base && setDraft({ name: "New system scenario", description: "", params: structuredClone(base.params), duration_h: 8, time_step_min: 10, published: false })}><Plus className="size-4" />New system scenario</Button>
      </PageHeader>
      {list.error !== null && <ErrorBox error={list.error} retry={list.reload} />}
      {list.loading && !list.data && <Loading />}
      {list.data && (
        <table className="data">
          <thead><tr><th>Scenario</th><th>Type</th><th>Published</th><th>Updated</th><th /></tr></thead>
          <tbody>{list.data.items.map((s) => (
            <tr key={s.id}>
              <td>{s.name}<div className="tabular-nums text-[11px] text-ivory/50">{s.id}</div></td>
              <td className="tabular-nums text-xs">{s.is_builtin ? "BUILT-IN" : "SYSTEM"}</td>
              <td><button onClick={() => publish(s)} className={`tabular-nums text-xs border rounded-[2px] px-2 py-0.5 ${s.published ? "border-sage text-sage" : "border-stone text-stone"}`} aria-label={s.published ? "Unpublish" : "Publish"}>{s.published ? "PUBLISHED" : "HIDDEN"}</button></td>
              <td className="tabular-nums text-xs">{fmtDate(s.updated_at)}</td>
              <td className="text-right whitespace-nowrap space-x-1">
                <Button size="sm" variant="secondary" onClick={() => setInspect(s)}><Eye className="size-3.5" /></Button>
                <Button size="sm" variant="secondary" onClick={() => setDraft({ id: s.id, name: s.name, description: s.description, params: structuredClone(s.params), duration_h: s.duration_h, time_step_min: s.time_step_min, published: s.published })} aria-label={`Edit ${s.name}`}><Pencil className="size-3.5" /></Button>
                <Button size="sm" variant="secondary" disabled={s.is_builtin} title={s.is_builtin ? "Built-in scenarios cannot be deleted; unpublish instead" : "Delete"} onClick={() => setDel(s)} aria-label={`Delete ${s.name}`}><Trash2 className="size-3.5" /></Button>
              </td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <Modal open={!!draft} onClose={() => setDraft(null)} title={draft?.id ? "Edit system scenario" : "Create system scenario"} wide>
        {draft && (
          <div className="space-y-4">
            <div className="grid sm:grid-cols-[1fr_110px_110px] gap-3">
              <Field label="Name"><Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></Field>
              <Field label="Duration (h)"><Input type="number" value={draft.duration_h} onChange={(e) => setDraft({ ...draft, duration_h: Number(e.target.value) })} /></Field>
              <Field label="Step (min)"><Input type="number" value={draft.time_step_min} onChange={(e) => setDraft({ ...draft, time_step_min: Number(e.target.value) })} /></Field>
            </div>
            <Field label="Description"><Input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></Field>
            <ParamsEditor value={draft.params} onChange={(p) => setDraft({ ...draft, params: p })} />
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.published} onChange={(e) => setDraft({ ...draft, published: e.target.checked })} />Published (visible to all users)</label>
            {err !== null && <ErrorBox error={err} />}
            <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setDraft(null)}>Cancel</Button><Button busy={busy} onClick={save}>Save</Button></div>
          </div>
        )}
      </Modal>
      <Modal open={!!inspect} onClose={() => setInspect(null)} title={inspect?.name ?? ""} wide>
        <pre className="text-[11px] tabular-nums bg-ink/5 p-3 rounded-[3px] overflow-auto max-h-[60vh]">{JSON.stringify(inspect, null, 2)}</pre>
      </Modal>
      <ConfirmDialog open={!!del} danger busy={busy} title="Delete system scenario?" confirmLabel="Delete" onClose={() => setDel(null)} onConfirm={doDelete}
        body={<>Deletes <b>{del?.name}</b> for every user. Existing simulations keep their stored configuration.</>} />
    </div>
  );
}

// ------------------------------------------------------------------ optimisation monitoring
function StatBlock({ title, s }: { title: string; s: OptStats }) {
  return (
    <div className="border border-ivory/10 p-5 bg-forest/50">
      <div className="label-caps text-brass">{title}</div>
      <div className="grid grid-cols-2 gap-4 mt-3">
        <Readout label="Runs" value={s.runs} /><Readout label="Success / fail" value={`${s.succeeded} / ${s.failed}`} />
        <Readout label="Avg runtime" value={s.avg_runtime_s === null ? "—" : `${(s.avg_runtime_s * 1000).toFixed(1)} ms`} />
        <Readout label="Avg utilisation" value={fmtNum(s.avg_utilization_pct)} unit="%" />
        <Readout label="Avg baseline exp." value={fmtNum(s.avg_baseline_exposure)} />
        <Readout label="Avg optimised exp." value={fmtNum(s.avg_optimized_exposure)} />
      </div>
    </div>
  );
}

export function AdminOptimization() {
  const d = useAsync(() => api.admin.optimization(), []);
  return (
    <div className="max-w-7xl">
      <PageHeader kicker="Optimization monitoring" title="Solver activity"><Button size="sm" variant="secondary" onClick={d.reload}><RefreshCw className="size-3.5" />Refresh</Button></PageHeader>
      {d.error !== null && <ErrorBox error={d.error} retry={d.reload} />}
      {d.loading && !d.data && <Loading />}
      {d.data && (d.data.total.runs === 0 ? <Empty title="No optimiser runs yet" body="Greedy and MILP runs appear here once users run simulations." /> : (
        <div className="space-y-8">
          <div className="grid lg:grid-cols-3 gap-4"><StatBlock title="All methods" s={d.data.total} /><StatBlock title="Greedy" s={d.data.greedy} /><StatBlock title="MILP" s={d.data.milp} /></div>
          <section>
            <h2 className="font-display text-lg mb-2">Baseline vs optimised exposure (recent runs)</h2>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={[...d.data.recent].reverse().map((r) => ({ id: `${r.method}·${r.simulation_id.slice(4, 9)}`, baseline: +r.baseline_exposure.toFixed(1), optimised: +r.exposure.toFixed(1) }))}>
                  <CartesianGrid vertical={false} stroke="#397bc4" strokeOpacity={0.12} /><XAxis dataKey="id" tick={{ ...DARK_TICK, fontSize: 9 }} /><YAxis tick={DARK_TICK} /><Tooltip {...TT} /><Legend />
                  <Bar dataKey="baseline" fill="#a9c8e9" isAnimationActive={false} /><Bar dataKey="optimised" fill="#397bc4" isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
          <table className="data"><thead><tr><th>Time</th><th>Simulation</th><th>Method</th><th>Status</th><th>Budget</th><th>Used</th><th>Improvement</th><th>Runtime</th></tr></thead>
            <tbody>{d.data.recent.map((r) => (
              <tr key={r.id}><td className="tabular-nums text-xs">{fmtDate(r.created_at)}</td><td className="tabular-nums text-xs">{r.simulation_id}</td><td className="tabular-nums uppercase text-xs">{r.method}</td><td><StatusPill status={r.status} /></td>
                <td className="tabular-nums">{r.budget}</td><td className="tabular-nums">{fmtNum(r.resource_cost, 0)}</td><td className="tabular-nums">{fmtNum(r.improvement_pct, 2)}%</td><td className="tabular-nums">{(r.computation_time_s * 1000).toFixed(1)} ms</td></tr>
            ))}</tbody></table>
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ analytics
export function AdminAnalytics() {
  const d = useAsync(() => api.admin.analytics(), []);
  const PIE = ["#752e32", "#a7b8e8", "#397bc4", "#c56d43", "#a9a89d", "#bfddf7"];
  return (
    <div className="max-w-7xl">
      <PageHeader kicker="System analytics" title="Usage and outcomes" sub="Computed from stored simulation and optimisation records." />
      {d.error !== null && <ErrorBox error={d.error} retry={d.reload} />}
      {d.loading && !d.data && <Loading />}
      {d.data && (d.data.volume_by_day.length === 0 ? <Empty title="No data yet" body="Charts appear after the first simulation is submitted." /> : (
        <div className="grid lg:grid-cols-2 gap-10">
          <section>
            <h2 className="font-display text-lg mb-2">Simulation volume over time</h2>
            <div className="h-60"><ResponsiveContainer width="100%" height="100%">
              <BarChart data={d.data.volume_by_day}><CartesianGrid vertical={false} stroke="#397bc4" strokeOpacity={0.12} /><XAxis dataKey="date" tick={DARK_TICK} /><YAxis allowDecimals={false} tick={DARK_TICK} /><Tooltip {...TT} /><Legend />
                {["COMPLETED", "FAILED", "CANCELLED", "RUNNING", "QUEUED"].map((k, i) => <Bar key={k} dataKey={k} stackId="v" fill={["#8fc3a5", "#d84d3e", "#a9a89d", "#a7b8e8", "#c9d2cc"][i]} isAnimationActive={false} maxBarSize={40} />)}</BarChart>
            </ResponsiveContainer></div>
          </section>
          <section>
            <h2 className="font-display text-lg mb-2">Completion rate</h2>
            <div className="tabular-nums text-6xl text-sage mt-6">{d.data.completion_rate_pct === null ? "—" : `${d.data.completion_rate_pct.toFixed(1)}%`}</div>
            <p className="text-sm text-ivory/55 mt-2">of finished jobs completed successfully (failed jobs count against it).</p>
          </section>
          <section>
            <h2 className="font-display text-lg mb-2">Scenario popularity</h2>
            <div className="h-60"><ResponsiveContainer width="100%" height="100%">
              <BarChart data={d.data.scenario_popularity} layout="vertical" margin={{ left: 40 }}><CartesianGrid horizontal={false} stroke="#397bc4" strokeOpacity={0.12} /><XAxis type="number" allowDecimals={false} tick={DARK_TICK} /><YAxis type="category" dataKey="scenario" tick={DARK_TICK} width={130} /><Tooltip {...TT} />
                <Bar dataKey="count" fill="#397bc4" isAnimationActive={false} maxBarSize={36} /></BarChart>
            </ResponsiveContainer></div>
          </section>
          <section>
            <h2 className="font-display text-lg mb-2">Optimisation method usage</h2>
            {d.data.optimization_method_usage.length ? (
              <div className="h-60"><ResponsiveContainer width="100%" height="100%">
                <PieChart><Pie data={d.data.optimization_method_usage} dataKey="count" nameKey="method" outerRadius={90} innerRadius={50} isAnimationActive={false} label={({ name, value }) => `${name} ${value}`}>
                  {d.data.optimization_method_usage.map((m, i) => <Cell key={m.method} fill={PIE[i % PIE.length]} />)}</Pie><Tooltip {...TT} /></PieChart>
              </ResponsiveContainer></div>
            ) : <p className="text-sm text-ivory/50">No optimiser runs.</p>}
          </section>
          <section>
            <h2 className="font-display text-lg mb-2">Peak risk category distribution (segments)</h2>
            <div className="h-60"><ResponsiveContainer width="100%" height="100%">
              <BarChart data={d.data.peak_risk_category_distribution}><CartesianGrid vertical={false} stroke="#397bc4" strokeOpacity={0.12} /><XAxis dataKey="category" tick={DARK_TICK} /><YAxis allowDecimals={false} tick={DARK_TICK} /><Tooltip {...TT} />
                <Bar dataKey="segments" isAnimationActive={false} maxBarSize={48}>{d.data.peak_risk_category_distribution.map((c) => <Cell key={c.category} fill={RISK_COLORS[c.category as keyof typeof RISK_COLORS]} />)}</Bar></BarChart>
            </ResponsiveContainer></div>
          </section>
          <section>
            <h2 className="font-display text-lg mb-2">Simulation failures</h2>
            {d.data.failures.length ? (
              <table className="data"><thead><tr><th>Time</th><th>Simulation</th><th>Error</th></tr></thead>
                <tbody>{d.data.failures.map((f) => <tr key={f.id}><td className="tabular-nums text-xs">{fmtDate(f.created_at)}</td><td className="tabular-nums text-xs">{f.id}<div className="opacity-60">{f.scenario_name}</div></td><td className="text-xs text-vermilion">{f.error}</td></tr>)}</tbody></table>
            ) : <p className="text-sm text-ivory/50">No failed simulations recorded.</p>}
          </section>
        </div>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ health
export function AdminHealth() {
  const d = useAsync(() => api.admin.health(), []);
  return (
    <div className="max-w-5xl">
      <PageHeader kicker="AWS / service health" title="Live checks" sub="Each row is the result of a real check executed just now. A service is never shown as connected unless its check succeeded.">
        <Button size="sm" variant="secondary" busy={d.loading} onClick={d.reload}><RefreshCw className="size-3.5" />Re-run checks</Button>
      </PageHeader>
      {d.error !== null && <ErrorBox error={d.error} retry={d.reload} />}
      {d.data && (
        <>
          <div className="flex flex-wrap gap-8 mb-6 tabular-nums text-sm">
            <div><div className="label-caps text-ivory/50">Execution mode</div><div className={`text-2xl ${d.data.mode === "AWS" ? "text-burnt" : "text-sage"}`}>{d.data.mode} MODE</div></div>
            <div><div className="label-caps text-ivory/50">Overall</div><div className="text-2xl">{d.data.overall.toUpperCase()}</div></div>
            <div><div className="label-caps text-ivory/50">Job dispatcher</div><div className="text-2xl">{d.data.job_dispatcher}</div></div>
          </div>
          <table className="data"><thead><tr><th>Service</th><th>Scope</th><th>Status</th><th>Latency</th><th>Detail</th></tr></thead>
            <tbody>{d.data.checks.map((c) => (
              <tr key={c.service}><td className="tabular-nums">{c.service}</td><td className="tabular-nums text-xs uppercase opacity-70">{c.kind}</td><td><StatusPill status={c.status} /></td><td className="tabular-nums text-xs">{c.latency_ms === null ? "—" : `${c.latency_ms} ms`}</td><td className="text-xs opacity-80">{c.detail}</td></tr>
            ))}</tbody></table>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ configuration
const CONFIG_FIELDS: { k: keyof SystemConfig; label: string; step?: number }[] = [
  { k: "default_duration_h", label: "Default simulation duration (h)" }, { k: "default_time_step_min", label: "Default time step (min)" },
  { k: "default_resource_budget", label: "Default resource budget" }, { k: "risk_moderate", label: "Moderate risk threshold" },
  { k: "risk_high", label: "High risk threshold" }, { k: "risk_critical", label: "Critical risk threshold" },
  { k: "v_safe_m", label: "Safe visibility V_safe (m)" }, { k: "v_min_m", label: "Minimum visibility V_min (m)" },
  { k: "max_network_size", label: "Maximum network size (segments)" }, { k: "max_duration_h", label: "Maximum duration (h)" },
  { k: "max_concurrent_jobs_per_user", label: "Max concurrent jobs per user" },
];

export function AdminConfig() {
  const d = useAsync(() => api.admin.config(), []);
  const scen = useAsync(() => api.admin.scenarios(), []);
  const [vals, setVals] = useState<SystemConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  useEffect(() => { if (d.data) setVals(d.data.values); }, [d.data]);
  const changed = vals && d.data ? (Object.keys(vals) as (keyof SystemConfig)[]).filter((k) => JSON.stringify(vals[k]) !== JSON.stringify(d.data!.values[k])) : [];
  const save = async () => {
    if (!vals) return;
    setBusy(true); setErr(null);
    try {
      const patch = Object.fromEntries(changed.map((k) => [k, vals[k]]));
      const r = await api.admin.patchConfig(patch);
      toast.success(`Saved ${Object.keys(r.changes).length} change(s); recorded in the audit log`);
      d.setData({ values: r.values });
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const OPTS = ["none", "greedy", "milp", "both"] as const;
  return (
    <div className="max-w-4xl">
      <PageHeader kicker="System configuration" title="Safe operating values" sub="Validated on the server. Risk thresholds apply to new simulations; existing runs keep the thresholds they were computed with. No credentials are exposed here." />
      {d.error !== null && <ErrorBox error={d.error} retry={d.reload} />}
      {vals && (
        <div className="space-y-6">
          <div className="grid sm:grid-cols-2 gap-x-8 gap-y-4">
            {CONFIG_FIELDS.map(({ k, label }) => (
              <Field key={k} label={label}><Input type="number" value={vals[k] as number} onChange={(e) => setVals({ ...vals, [k]: Number(e.target.value) })} className={changed.includes(k) ? "border-brass" : ""} /></Field>
            ))}
            <Field label="Default scenario">
              <Select value={vals.default_scenario_id} onChange={(e) => setVals({ ...vals, default_scenario_id: e.target.value })}>
                {scen.data?.items.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
            <Field label="Supported simulation modes (optimisers)">
              <div className="flex flex-wrap gap-3 h-10 items-center">
                {OPTS.map((o) => (
                  <label key={o} className="flex items-center gap-1.5 text-sm tabular-nums">
                    <input type="checkbox" checked={vals.supported_optimizers.includes(o)}
                      onChange={(e) => setVals({ ...vals, supported_optimizers: e.target.checked ? [...vals.supported_optimizers, o] : vals.supported_optimizers.filter((x) => x !== o) })} />{o}
                  </label>
                ))}
              </div>
            </Field>
          </div>
          {err !== null && <ErrorBox error={err} />}
          <div className="flex gap-2 items-center">
            <Button variant="admin" busy={busy} disabled={!changed.length} onClick={save}>Save {changed.length || ""} change{changed.length === 1 ? "" : "s"}</Button>
            <Button variant="secondary" disabled={!changed.length} onClick={() => setVals(d.data!.values)}>Discard</Button>
          </div>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ audit logs
export function AdminAudit() {
  const [action, setAction] = useState("");
  const [actor, setActor] = useState("");
  const [q, setQ] = useState({ action: "", actor: "" });
  const [page, setPage] = useState(1);
  const d = useAsync(() => api.admin.audit({ action: q.action || undefined, actor: q.actor || undefined, page, page_size: 30 }), [q, page]);
  useEffect(() => { const t = setTimeout(() => { setQ({ action, actor }); setPage(1); }, 300); return () => clearTimeout(t); }, [action, actor]);
  const ACTIONS = ["auth.user_login", "auth.admin_login", "auth.logout", "auth.change_password", "user.register", "user.create", "user.profile_update", "scenario.create", "scenario.update", "scenario.delete",
    "simulation.submit", "simulation.optimize", "simulation.delete", "admin.user_status", "admin.role_change", "admin.scenario_create", "admin.scenario_update", "admin.scenario_publish",
    "admin.scenario_unpublish", "admin.scenario_delete", "admin.config_change", "admin.simulation_cancel"];
  return (
    <div className="max-w-7xl">
      <PageHeader kicker="Audit logs" title="Recorded actions" sub="Passwords, tokens and secrets are never logged.">
        <Select className="w-56" value={action} onChange={(e) => setAction(e.target.value)} aria-label="Filter by action"><option value="">All actions</option>{ACTIONS.map((a) => <option key={a}>{a}</option>)}</Select>
        <Input className="w-56" placeholder="Actor email contains" value={actor} onChange={(e) => setActor(e.target.value)} aria-label="Filter by actor" />
      </PageHeader>
      {d.error !== null && <ErrorBox error={d.error} retry={d.reload} />}
      {d.loading && !d.data && <Loading />}
      {d.data && (d.data.items.length ? (
        <>
          <table className="data"><thead><tr><th>Timestamp</th><th>Actor</th><th>Action</th><th>Target</th><th>Result</th><th>Details</th></tr></thead>
            <tbody>{d.data.items.map((a) => (
              <tr key={a.id}><td className="tabular-nums text-xs whitespace-nowrap">{fmtDate(a.ts)}</td><td className="tabular-nums text-xs">{a.actor ?? "—"}</td><td className="tabular-nums text-xs text-brass">{a.action}</td>
                <td className="tabular-nums text-[11px] opacity-70">{a.target ?? "—"}</td><td><StatusPill status={a.result} /></td>
                <td className="tabular-nums text-[11px] opacity-70 max-w-sm break-all">{Object.keys(a.details ?? {}).length ? JSON.stringify(a.details) : ""}</td></tr>
            ))}</tbody></table>
          <Pager page={d.data.page} pageSize={d.data.page_size} total={d.data.total} onPage={setPage} />
        </>
      ) : <Empty title="No matching audit entries" />)}
    </div>
  );
}

// ------------------------------------------------------------------ profile
export function AdminProfile() {
  const user = useAuth((s) => s.user)!;
  const setUser = useAuth((s) => s.setUser);
  return (
    <div className="max-w-4xl">
      <PageHeader kicker="Admin profile" title={user.name} sub="Administrator account. Role changes for any account (including this one) go through User Management and cannot remove the last active administrator." />
      <div className="grid md:grid-cols-2 gap-12">
        <ProfileFacts user={user} />
        <section className="space-y-10">
          <div><h2 className="font-display text-xl mb-4">Sign-in methods</h2><SignInMethods user={user} onChange={setUser} /></div>
          {(user.auth_methods ?? ["password"]).includes("password") && <div><h2 className="font-display text-xl mb-4">Change password</h2><PasswordForm /></div>}
        </section>
      </div>
    </div>
  );
}
