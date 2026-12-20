import { Ban, CheckCircle2, Eye, RefreshCw, Search, ShieldAlert, Trash2, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, ConfirmDialog, Empty, ErrorBox, Input, Loading, Modal, PageHeader, Pager, Select, StatusPill } from "../../components/common/ui";
import { useAsync } from "../../hooks/useAsync";
import { api, downloadExport } from "../../services/api";
import { toast } from "../../store";
import type { SimulationRecord, User } from "../../types/api";
import { fmtBytes, fmtDate, fmtNum, fmtVis } from "../../utils/risk";

export const DARK_TICK = { fontSize: 11, fill: "#3e5373" };   // axis labels on the light winter console

function Metric({ k, v, tone, sub }: { k: string; v: React.ReactNode; tone?: string; sub?: string }) {
  return (
    <div className="px-5 py-4 border-r border-b border-ivory/10">
      <div className="label-caps text-ivory/50">{k}</div>
      <div className="tabular-nums text-3xl mt-1" style={tone ? { color: tone } : undefined}>{v}</div>
      {sub && <div className="text-xs text-ivory/45 mt-0.5 tabular-nums">{sub}</div>}
    </div>
  );
}

// ------------------------------------------------------------------ dashboard
export function AdminDashboard() {
  const d = useAsync(() => api.admin.dashboard(), []);
  const ds = useAsync(() => api.admin.dataSources(false), []);
  const h = useAsync(() => api.admin.health(), []);
  return (
    <div className="max-w-7xl">
      <PageHeader kicker="Admin overview" title="System at a glance" sub="All counts are read from stored records; zero means zero.">
        <Button variant="secondary" size="sm" onClick={() => { d.reload(); h.reload(); }}><RefreshCw className="size-3.5" />Refresh</Button>
      </PageHeader>
      {d.loading && !d.data && <Loading />}
      {d.error !== null && <ErrorBox error={d.error} retry={d.reload} />}
      {d.data && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-5 border-t border-l border-ivory/10 bg-forest/60">
            <Metric k="Registered users" v={d.data.users.total} sub={`${d.data.users.active_admins} active admin(s)`} />
            <Metric k="Active users" v={d.data.users.active} />
            <Metric k="Route analyses" v={d.data.route_analyses} sub="Find Safest Route" />
            <Metric k="Total simulations" v={d.data.simulations.total} sub={`${d.data.by_kind.real ?? 0} place checks · ${d.data.by_kind.synthetic ?? 0} synthetic`} />
            <Metric k="Completed" v={d.data.simulations.completed} tone="#8fc3a5" />
            <Metric k="Failed" v={d.data.simulations.failed} tone={d.data.simulations.failed ? "#d84d3e" : undefined} />
            <Metric k="Running jobs" v={d.data.simulations.running + d.data.simulations.queued} sub={`${d.data.simulations.queued} queued`} />
            <Metric k="Optimisation runs" v={d.data.optimization_runs} sub="greedy + MILP" />
            <Metric k="Cancelled" v={d.data.simulations.cancelled} />
            <Metric k="Data sources" v={<span className="text-xl">{ds.data ? `${ds.data.requests.filter((r) => r.failed === 0 || (r.last_success && (!r.last_error))).length}/${ds.data.requests.length} ok` : "…"}</span>} sub="from the request log" />
            <Metric k="Result storage" v={<span className="text-xl">{fmtBytes(d.data.storage_bytes)}</span>} />
            <Metric k="Execution mode" v={<span className="text-xl">{d.data.mode}</span>} tone={d.data.mode === "AWS" ? "#c56d43" : "#397bc4"} />
          </div>
          <div className="grid lg:grid-cols-[1.4fr_1fr] gap-8 mt-8">
            <section>
              <h2 className="font-display text-lg mb-2">Recent system activity</h2>
              {d.data.recent_activity.length ? (
                <table className="data"><thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Result</th></tr></thead>
                  <tbody>{d.data.recent_activity.map((a) => (
                    <tr key={a.id} className="border-ivory/10"><td className="tabular-nums text-xs">{fmtDate(a.ts)}</td><td className="tabular-nums text-xs">{a.actor ?? "—"}</td><td className="tabular-nums text-xs text-brass">{a.action}</td><td><StatusPill status={a.result} /></td></tr>
                  ))}</tbody></table>
              ) : <p className="text-sm text-ivory/50">No activity recorded yet.</p>}
              <h2 className="font-display text-lg mb-2 mt-6">Recent failures</h2>
              {d.data.recent_failures.length ? (
                <ul className="divide-y divide-ivory/10 border-y border-ivory/10 text-sm">{d.data.recent_failures.map((f) => (
                  <li key={f.id} className="py-2"><span className="tabular-nums text-xs text-ivory/60">{fmtDate(f.created_at)}</span> · {f.name}<div className="text-xs text-vermilion">{f.error}</div></li>))}</ul>
              ) : <p className="text-sm text-ivory/50">No failed jobs.</p>}
              <h2 className="font-display text-lg mb-2 mt-6">External data sources</h2>
              {ds.data && (ds.data.requests.length ? <ul className="divide-y divide-ivory/10 border-y border-ivory/10 text-sm">{ds.data.requests.map((r) => (
                <li key={r.source} className="py-2 flex justify-between gap-3"><span className="tabular-nums">{r.source}</span><span className="text-xs text-ivory/60">{r.last_success ? `ok ${fmtDate(r.last_success)}` : "never succeeded"}{r.last_error ? ` · last error: ${r.last_error.slice(0, 60)}` : ""}</span></li>))}</ul>
                : <p className="text-sm text-ivory/50">No provider requests yet.</p>)}
            </section>
            <section>
              <h2 className="font-display text-lg mb-2">Service health</h2>
              {h.loading && !h.data && <Loading label="Running health checks" />}
              {h.error !== null && <ErrorBox error={h.error} />}
              {h.data && <ul className="divide-y divide-ivory/10 border-y border-ivory/10">{h.data.checks.map((c) => (
                <li key={c.service} className="flex justify-between py-2 text-sm"><span className="tabular-nums">{c.service}</span><StatusPill status={c.status} /></li>
              ))}</ul>}
            </section>
          </div>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ users
export function AdminUsers() {
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const [page, setPage] = useState(1);
  const list = useAsync(() => api.admin.users({ search: q || undefined, role: role || undefined, page, page_size: 20 }), [q, role, page]);
  const [openId, setOpenId] = useState<string | null>(null);
  const detail = useAsync(() => (openId ? api.admin.user(openId) : Promise.resolve(null)), [openId]);
  const [confirm, setConfirm] = useState<{ kind: "status" | "role"; user: User; value: boolean | string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { const t = setTimeout(() => { setQ(search); setPage(1); }, 300); return () => clearTimeout(t); }, [search]);

  const apply = async () => {
    if (!confirm) return;
    setBusy(true);
    try {
      if (confirm.kind === "status") await api.admin.setStatus(confirm.user.id, confirm.value as boolean);
      else await api.admin.setRole(confirm.user.id, confirm.value as string);
      toast.success("User updated");
      setConfirm(null); list.reload(); detail.reload();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="max-w-7xl">
      <PageHeader kicker="User management" title="Accounts">
        <div className="relative"><Search className="size-4 absolute left-3 top-3 opacity-50" /><Input className="pl-9 w-64" placeholder="Search name or email" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search users" /></div>
        <Select value={role} onChange={(e) => { setRole(e.target.value); setPage(1); }} className="w-36" aria-label="Filter by role"><option value="">All roles</option><option value="USER">USER</option><option value="ADMIN">ADMIN</option></Select>
      </PageHeader>
      {list.error !== null && <ErrorBox error={list.error} retry={list.reload} />}
      {list.loading && !list.data && <Loading />}
      {list.data && (
        <>
          <div className="overflow-x-auto">
            <table className="data">
              <thead><tr><th>User</th><th>Role</th><th>Status</th><th>Simulations</th><th>Created</th><th>Last sign-in</th><th /></tr></thead>
              <tbody>
                {list.data.items.map((u) => (
                  <tr key={u.id}>
                    <td>{u.name}<div className="tabular-nums text-[11px] text-ivory/50">{u.email}</div></td>
                    <td className={`tabular-nums text-xs ${u.role === "ADMIN" ? "text-brass" : ""}`}>{u.role}</td>
                    <td>{u.is_active ? <span className="text-sage text-xs tabular-nums">ACTIVE</span> : <span className="text-vermilion text-xs tabular-nums">DEACTIVATED</span>}</td>
                    <td className="tabular-nums">{u.simulation_count}</td>
                    <td className="tabular-nums text-xs">{fmtDate(u.created_at)}</td>
                    <td className="tabular-nums text-xs">{fmtDate(u.last_login_at)}</td>
                    <td className="text-right"><Button size="sm" variant="secondary" onClick={() => setOpenId(u.id)}><Eye className="size-3.5" />Inspect</Button></td>
                  </tr>
                ))}
                {!list.data.items.length && <tr><td colSpan={7} className="text-center py-6 text-ivory/50">No users match.</td></tr>}
              </tbody>
            </table>
          </div>
          <Pager page={list.data.page} pageSize={list.data.page_size} total={list.data.total} onPage={setPage} />
        </>
      )}

      <Modal open={!!openId} onClose={() => setOpenId(null)} title="User details" wide>
        {detail.loading && <Loading />}
        {detail.error !== null && <ErrorBox error={detail.error} />}
        {detail.data && (
          <div className="space-y-5 text-sm">
            <div className="flex flex-wrap justify-between gap-4">
              <div><div className="font-display text-2xl">{detail.data.user.name}</div><div className="tabular-nums text-xs opacity-60">{detail.data.user.email} · {detail.data.user.id}</div></div>
              <div className="flex gap-2">
                {detail.data.user.is_active
                  ? <Button size="sm" variant="danger" onClick={() => setConfirm({ kind: "status", user: detail.data!.user, value: false })}><Ban className="size-3.5" />Deactivate</Button>
                  : <Button size="sm" onClick={() => setConfirm({ kind: "status", user: detail.data!.user, value: true })}><CheckCircle2 className="size-3.5" />Activate</Button>}
                <Button size="sm" variant="secondary" onClick={() => setConfirm({ kind: "role", user: detail.data!.user, value: detail.data!.user.role === "ADMIN" ? "USER" : "ADMIN" })}>
                  <ShieldAlert className="size-3.5" />Make {detail.data.user.role === "ADMIN" ? "USER" : "ADMIN"}
                </Button>
              </div>
            </div>
            <div className="grid grid-cols-4 gap-4 tabular-nums">
              <div><div className="label-caps opacity-60">Role</div>{detail.data.user.role}</div>
              <div><div className="label-caps opacity-60">Status</div>{detail.data.user.is_active ? "active" : "deactivated"}</div>
              <div><div className="label-caps opacity-60">Private scenarios</div>{detail.data.private_scenarios}</div>
              <div><div className="label-caps opacity-60">Runs by status</div>{Object.entries(detail.data.simulation_stats).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}</div>
            </div>
            <div>
              <div className="label-caps opacity-60 mb-1">Simulation activity</div>
              {detail.data.simulations.length ? (
                <table className="data"><thead><tr><th>ID</th><th>Scenario</th><th>Status</th><th>Created</th></tr></thead>
                  <tbody>{detail.data.simulations.map((s) => <tr key={s.id}><td className="tabular-nums text-xs">{s.id}</td><td>{s.scenario_name}</td><td><StatusPill status={s.status} /></td><td className="tabular-nums text-xs">{fmtDate(s.created_at)}</td></tr>)}</tbody></table>
              ) : <p className="opacity-60">No simulations.</p>}
            </div>
          </div>
        )}
      </Modal>
      <ConfirmDialog open={!!confirm} busy={busy} onClose={() => setConfirm(null)} onConfirm={apply} danger={confirm?.value === false || confirm?.value === "USER"}
        title={confirm?.kind === "role" ? "Change role?" : confirm?.value ? "Activate account?" : "Deactivate account?"}
        body={confirm && (confirm.kind === "role"
          ? <>Change <b>{confirm.user.email}</b> to <b>{String(confirm.value)}</b>. Their existing sessions end immediately. The server refuses to remove the final active administrator.</>
          : confirm.value ? <>Allow <b>{confirm.user.email}</b> to sign in again.</> : <>Sign <b>{confirm.user.email}</b> out everywhere and block sign-in.</>)} />
    </div>
  );
}

// ------------------------------------------------------------------ simulations
export function AdminSimulations() {
  const [f, setF] = useState({ status: "", user_id: "", scenario: "", search: "" });
  const [page, setPage] = useState(1);
  const list = useAsync(() => api.admin.simulations({ ...f, page, page_size: 20 }), [f, page]);
  const users = useAsync(() => api.admin.users({ page_size: 200 }), []);
  const scen = useAsync(() => api.admin.scenarios(), []);
  const [open, setOpen] = useState<SimulationRecord | null>(null);
  const res = useAsync(() => (open?.status === "COMPLETED" ? api.results(open.id) : Promise.resolve(null)), [open]);
  const [del, setDel] = useState<SimulationRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (v: string) => { setF({ ...f, [k]: v }); setPage(1); };

  const cancel = async (s: SimulationRecord) => {
    try { await api.admin.cancel(s.id); toast.success("Job cancelled"); list.reload(); } catch (e) { toast.error((e as Error).message); }
  };
  const doDelete = async () => {
    if (!del) return;
    setBusy(true);
    try { await api.deleteSimulation(del.id, true); toast.success("Simulation deleted"); setDel(null); setOpen(null); list.reload(); }
    catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="max-w-7xl">
      <PageHeader kicker="Simulation management" title="All simulations" sub="Across every user. Deletion needs confirmation and is audited." />
      <div className="flex flex-wrap gap-2 mb-4">
        <Input className="w-56" placeholder="Search simulation ID" value={f.search} onChange={(e) => set("search")(e.target.value)} aria-label="Search by simulation id" />
        <Select className="w-40" value={f.status} onChange={(e) => set("status")(e.target.value)} aria-label="Status"><option value="">All statuses</option>{["QUEUED", "RUNNING", "COMPLETED", "FAILED", "CANCELLED"].map((s) => <option key={s}>{s}</option>)}</Select>
        <Select className="w-56" value={f.user_id} onChange={(e) => set("user_id")(e.target.value)} aria-label="User"><option value="">All users</option>{users.data?.items.map((u) => <option key={u.id} value={u.id}>{u.email}</option>)}</Select>
        <Select className="w-52" value={f.scenario} onChange={(e) => set("scenario")(e.target.value)} aria-label="Scenario"><option value="">All scenarios</option>{scen.data?.items.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}<option value="Custom">Custom params</option></Select>
      </div>
      {list.error !== null && <ErrorBox error={list.error} retry={list.reload} />}
      {list.loading && !list.data && <Loading />}
      {list.data && (list.data.items.length ? (
        <>
          <div className="overflow-x-auto">
            <table className="data">
              <thead><tr><th>Simulation</th><th>User</th><th>Status</th><th>Env</th><th>Created</th><th>Budget</th><th>Exposure</th><th /></tr></thead>
              <tbody>{list.data.items.map((s) => (
                <tr key={s.id}>
                  <td>{s.scenario_name}<div className="tabular-nums text-[11px] text-ivory/50">{s.id}</div></td>
                  <td className="tabular-nums text-xs">{s.user_email}</td>
                  <td><StatusPill status={s.status} /></td>
                  <td className="tabular-nums text-xs uppercase">{s.execution_env}</td>
                  <td className="tabular-nums text-xs">{fmtDate(s.created_at)}</td>
                  <td className="tabular-nums">{s.resource_budget}</td>
                  <td className="tabular-nums text-xs">{fmtNum(s.baseline_exposure)} → {fmtNum(s.optimized_exposure)}</td>
                  <td className="text-right whitespace-nowrap space-x-1">
                    <Button size="sm" variant="secondary" onClick={() => setOpen(s)}><Eye className="size-3.5" />Inspect</Button>
                    {s.status === "QUEUED" && <Button size="sm" variant="secondary" onClick={() => cancel(s)}><XCircle className="size-3.5" />Cancel</Button>}
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <Pager page={list.data.page} pageSize={list.data.page_size} total={list.data.total} onPage={setPage} />
        </>
      ) : <Empty title="No simulations" body="Nothing matches these filters (or no user has run a simulation yet)." />)}

      <Modal open={!!open} onClose={() => setOpen(null)} title={`Simulation ${open?.id ?? ""}`} wide>
        {open && (
          <div className="space-y-5 text-sm">
            <div className="flex flex-wrap items-center gap-3"><StatusPill status={open.status} /><span className="tabular-nums text-xs">{open.user_email}</span><span className="tabular-nums text-xs opacity-60">env {open.execution_env}</span></div>
            {open.error && <ErrorBox error={`Recorded error: ${open.error}`} />}
            {res.loading && <Loading label="Loading results" />}
            {res.data && (
              <>
                <div className="grid grid-cols-4 gap-4 tabular-nums">
                  <div><div className="label-caps opacity-60">Segments</div>{res.data.result.summary.segments}</div>
                  <div><div className="label-caps opacity-60">Min visibility</div>{fmtVis(res.data.result.summary.min_visibility_m)}</div>
                  <div><div className="label-caps opacity-60">Max risk</div>{res.data.result.summary.max_risk.toFixed(1)}</div>
                  <div><div className="label-caps opacity-60">Engine time</div>{res.data.result.summary.runtime_s.toFixed(3)} s</div>
                </div>
                <table className="data"><thead><tr><th>Optimiser</th><th>Status</th><th>Exposure</th><th>Improvement</th><th>Cost</th></tr></thead>
                  <tbody>{Object.entries(res.data.optimization.runs).map(([m, r]) => r && <tr key={m}><td className="tabular-nums uppercase">{m}</td><td><StatusPill status={r.status} /></td><td className="tabular-nums">{fmtNum(r.exposure)}</td><td className="tabular-nums">{fmtNum(r.improvement_pct, 2)}%</td><td className="tabular-nums">{fmtNum(r.resource_cost, 0)}/{r.budget}</td></tr>)}</tbody></table>
                <div className="flex gap-2"><Button size="sm" variant="secondary" onClick={() => downloadExport(open.id, "json").catch((e) => toast.error(e.message))}>Download JSON</Button><Button size="sm" variant="secondary" onClick={() => downloadExport(open.id, "pdf").catch((e) => toast.error(e.message))}>Download PDF</Button></div>
              </>
            )}
            {res.error !== null && <ErrorBox error={res.error} />}
            <details><summary className="cursor-pointer label-caps opacity-70">Configuration</summary>
              <pre className="mt-2 text-[11px] tabular-nums bg-ink/5 p-3 rounded-[3px] overflow-auto max-h-64">{JSON.stringify(open.config, null, 2)}</pre></details>
            <div className="flex justify-end"><Button variant="danger" size="sm" disabled={open.status === "RUNNING" || open.status === "QUEUED"} onClick={() => setDel(open)}><Trash2 className="size-3.5" />Delete record</Button></div>
          </div>
        )}
      </Modal>
      <ConfirmDialog open={!!del} danger busy={busy} title="Delete another user's simulation?" confirmLabel="Delete permanently" onClose={() => setDel(null)} onConfirm={doDelete}
        body={<>Deletes <span className="tabular-nums">{del?.id}</span> owned by {del?.user_email}, including stored results. This action is recorded in the audit log.</>} />
    </div>
  );
}
