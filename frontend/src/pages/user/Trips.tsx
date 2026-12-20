import { ArrowRight, Loader2, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ConfirmDialog, ErrorBox, Loading, StatusPill } from "../../components/common/ui";
import PlaceInput from "../../components/route/PlaceInput";
import { LEVEL_COLOR } from "../../components/route/RouteMap";
import { useAsync } from "../../hooks/useAsync";
import { api } from "../../services/api";
import { toast } from "../../store";
import type { PlaceRef, Trip } from "../../types/api";

function TripCard({ t, onDelete, onRecheck, busy }: { t: Trip; onDelete: () => void; onRecheck: () => void; busy: boolean }) {
  return (
    <article className="bg-white rounded-[18px] border border-ink/10 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-xl flex flex-wrap items-center gap-2">{t.origin.name}<ArrowRight className="size-4 text-sunrise" />{t.destination.name}</h3>
          <div className="text-xs text-ink/55">{t.name !== `${t.origin.name} → ${t.destination.name}` ? `${t.name} · ` : ""}{t.straight_line_km} km in a straight line · saved {new Date(t.created_at).toLocaleDateString()}</div>
        </div>
        <div className="flex gap-2">
          <button onClick={onRecheck} disabled={busy} className="h-10 px-4 rounded-full bg-dawn text-white flex items-center gap-2 disabled:opacity-60">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}Check now</button>
          <button onClick={onDelete} aria-label={`Delete trip ${t.name}`} className="size-10 grid place-items-center rounded-full hover:bg-coral/10 text-ink/50 hover:text-coral"><Trash2 className="size-5" /></button>
        </div>
      </div>
      {t.analyses.length > 0 ? (
        <ul className="mt-3 divide-y divide-ink/5">
          {t.analyses.slice(0, 5).map((a) => (
            <li key={a.simulation_id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
              <span className="size-2.5 rounded-full" style={{ background: a.recommended_level ? LEVEL_COLOR[a.recommended_level] : "#7f93ad" }} />
              <span className="min-w-[10rem]">{a.departure_local ? `Departure ${a.departure_local.replace("T", " ")}` : new Date(a.created_at).toLocaleString()}</span>
              <StatusPill status={a.status} />
              {a.recommended && <span className="text-ink/60">Recommended {a.recommended}</span>}
              {a.status !== "DELETED" && <Link to={`/user/route?sim=${a.simulation_id}`} className="underline ml-auto">{a.status === "COMPLETED" ? "Open" : "View"}</Link>}
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-ink/55 mt-3">Not checked yet. Press "Check now".</p>}
    </article>
  );
}

export default function Trips({ embedded }: { embedded?: boolean } = {}) {
  const trips = useAsync(() => api.trips.list(), []);
  const nav = useNavigate();
  const [o, setO] = useState<PlaceRef | null>(null);
  const [d, setD] = useState<PlaceRef | null>(null);
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [del, setDel] = useState<Trip | null>(null);
  const add = async () => {
    if (!o || !d) { toast.error("Choose both places from the suggestions"); return; }
    setBusy("new"); setErr(null);
    try {
      await api.trips.create({ origin: o, destination: d, name: name.trim() || undefined });
      toast.success("Trip saved"); setO(null); setD(null); setName(""); setAdding(false); trips.reload();
    } catch (e) { setErr(e); } finally { setBusy(null); }
  };
  const recheck = async (t: Trip) => {
    setBusy(t.id);
    try { const s = await api.trips.recheck(t.id, "now"); nav(`/user/route?sim=${s.id}`); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not start the check"); } finally { setBusy(null); }
  };
  const remove = async () => {
    if (!del) return;
    try { await api.trips.remove(del.id); toast.success("Trip deleted"); setDel(null); trips.reload(); } catch (e) { toast.error((e as Error).message); }
  };
  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        {embedded ? <p className="text-ink/70">Journeys you make often. Re-check them for a new departure time before you leave.</p>
          : <div><h1 className="font-display text-3xl md:text-4xl">My trips</h1><p className="text-ink/60 mt-1">Journeys you make often. Re-check them before you leave.</p></div>}
        <button onClick={() => setAdding((v) => !v)} className="h-11 px-4 rounded-full bg-forest text-white flex items-center gap-2"><Plus className="size-4" />Add a trip</button>
      </div>
      {adding && (
        <section className="bg-white rounded-[18px] border border-ink/10 p-5 grid md:grid-cols-2 gap-4">
          <PlaceInput label="Starting point" placeholder="Where are you starting from?" value={o} onChange={setO} accent="#397bc4" allowLocate />
          <PlaceInput label="Destination" placeholder="Where do you want to go?" value={d} onChange={setD} accent="#397bc4" />
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Trip name (optional)" aria-label="Trip name" maxLength={120} className="field h-12 px-4" />
          <button onClick={add} disabled={busy === "new"} className="h-12 rounded-[10px] bg-dawn text-white font-semibold">Save trip</button>
          {err !== null && <div className="md:col-span-2"><ErrorBox error={err} /></div>}
        </section>
      )}
      {trips.error ? <ErrorBox error={trips.error} retry={trips.reload} /> : !trips.data ? <Loading /> : trips.data.items.length === 0 ? (
        <p className="text-ink/60">No saved trips yet. Save one from a route result, or add one here.</p>
      ) : <div className="space-y-3">{trips.data.items.map((t) => <TripCard key={t.id} t={t} busy={busy === t.id} onRecheck={() => recheck(t)} onDelete={() => setDel(t)} />)}</div>}
      <ConfirmDialog open={!!del} title="Delete this trip?" body="The trip is removed from your list. Its past results stay in Saved results." confirmLabel="Delete trip" danger onConfirm={remove} onClose={() => setDel(null)} />
    </div>
  );
}
