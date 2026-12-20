import { Briefcase, Home as HomeIcon, MapPin, Navigation, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ConfirmDialog, ErrorBox, Loading } from "../../components/common/ui";
import PlaceInput from "../../components/route/PlaceInput";
import { useAsync } from "../../hooks/useAsync";
import { api } from "../../services/api";
import { toast } from "../../store";
import type { PlaceRef, SavedPlace } from "../../types/api";

const ICON = (label: string) => /home|ghar/i.test(label) ? HomeIcon : /work|office/i.test(label) ? Briefcase : MapPin;

function PlaceForm({ initial, onSave, onCancel, busy, err }: {
  initial?: SavedPlace; busy: boolean; err: unknown;
  onSave: (label: string, place: PlaceRef) => void; onCancel: () => void;
}) {
  const [label, setLabel] = useState(initial?.label ?? "");
  const [place, setPlace] = useState<PlaceRef | null>(initial ? { name: initial.name, lat: initial.lat, lon: initial.lon } : null);
  const quick = ["Home", "Work", "College", "Family"];
  return (
    <form className="bg-white rounded-[16px] border border-[#c9dbef] p-5 space-y-4" onSubmit={(e) => { e.preventDefault(); if (label.trim() && place) onSave(label.trim(), place); }}>
      <div className="grid sm:grid-cols-[220px_1fr] gap-4">
        <label className="block">
          <span className="text-[13px] font-semibold text-[#34496a]">Name</span>
          <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} required placeholder="e.g. Home" className="field mt-1 h-14 w-full px-3 text-[16px]" />
          {!initial && <span className="flex flex-wrap gap-1.5 mt-2">{quick.map((q) => (
            <button type="button" key={q} onClick={() => setLabel(q)} className="h-7 px-2.5 rounded-full text-[13px] bg-[#edf6fa] border border-[#a9c8e9] hover:border-[#397bc4]">{q}</button>))}</span>}
        </label>
        <PlaceInput label="Location" placeholder="Search an address or place" value={place} onChange={setPlace} accent="#397bc4" allowLocate />
      </div>
      {err !== null && <ErrorBox error={err} />}
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !label.trim() || !place} className="h-11 px-5 rounded-[10px] bg-dawn text-white font-semibold disabled:opacity-50">{initial ? "Save changes" : "Save place"}</button>
        <button type="button" onClick={onCancel} className="h-11 px-4 rounded-[10px] border border-[#a9c8e9] bg-white text-[#102747]">Cancel</button>
      </div>
    </form>
  );
}

export default function Places() {
  const list = useAsync(() => api.places.list(), []);
  const nav = useNavigate();
  const [mode, setMode] = useState<"none" | "add" | string>("none");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [del, setDel] = useState<SavedPlace | null>(null);
  const items = list.data?.items ?? [];

  const save = async (label: string, p: PlaceRef, id?: string) => {
    setBusy(true); setErr(null);
    try {
      if (id) await api.places.update(id, { label, name: p.name, lat: p.lat, lon: p.lon });
      else await api.places.create({ label, name: p.name, lat: p.lat, lon: p.lon });
      toast.success(id ? "Place updated" : "Place saved");
      setMode("none"); list.reload();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!del) return;
    try { await api.places.remove(del.id); toast.success("Place deleted"); setDel(null); list.reload(); }
    catch (e) { toast.error((e as Error).message); }
  };
  const useIn = (p: SavedPlace, as: "origin" | "destination") =>
    nav("/user/route", { state: { [as]: { name: p.name, lat: p.lat, lon: p.lon, source: "saved" } } });

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-[34px] md:text-[40px] leading-tight">Saved places</h1>
          <p className="text-[#3e5373] mt-1">Home, work and places you visit often. They appear as one-tap choices when you search for a route.</p>
        </div>
        {mode === "none" && <button onClick={() => { setErr(null); setMode("add"); }} className="h-11 px-5 rounded-[10px] bg-dawn text-white font-semibold flex items-center gap-2"><Plus className="size-4" />Add a place</button>}
      </header>

      {mode === "add" && <PlaceForm busy={busy} err={err} onCancel={() => setMode("none")} onSave={(l, p) => void save(l, p)} />}

      {list.error ? <ErrorBox error={list.error} retry={list.reload} /> : list.loading && !list.data ? <Loading /> : items.length === 0 && mode !== "add" ? (
        <div className="text-center py-14 rounded-[18px] border border-dashed border-[#a9c8e9] bg-white/60">
          <MapPin className="size-8 mx-auto text-[#397bc4]" />
          <p className="font-semibold mt-3">No saved places yet</p>
          <p className="text-[#3e5373] text-sm mt-1">Save Home or Work to start route searches faster.</p>
        </div>
      ) : (
        <ul className="divide-y divide-[#dde9f5] bg-white rounded-[16px] border border-[#c9dbef]">
          {items.map((p) => {
            const Icon = ICON(p.label);
            return mode === p.id ? (
              <li key={p.id} className="p-3"><PlaceForm initial={p} busy={busy} err={err} onCancel={() => setMode("none")} onSave={(l, pl) => void save(l, pl, p.id)} /></li>
            ) : (
              <li key={p.id} className="flex flex-wrap items-center gap-4 p-4">
                <span className="size-11 rounded-full bg-[#e3eefa] grid place-items-center"><Icon className="size-5 text-[#2c64a3]" /></span>
                <div className="flex-1 min-w-[12rem]">
                  <div className="font-semibold">{p.label}</div>
                  <div className="text-[13px] text-[#4b5f7d] truncate">{p.name}</div>
                  <div className="font-mono text-[11px] text-[#6b7f9c]">{p.lat.toFixed(4)}, {p.lon.toFixed(4)}</div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button onClick={() => useIn(p, "origin")} className="h-9 px-3 rounded-[8px] border border-[#a9c8e9] bg-white text-sm flex items-center gap-1.5 hover:border-[#397bc4]"><Navigation className="size-4" />Start here</button>
                  <button onClick={() => useIn(p, "destination")} className="h-9 px-3 rounded-[8px] border border-[#a9c8e9] bg-white text-sm hover:border-[#397bc4]">Go here</button>
                  <button onClick={() => { setErr(null); setMode(p.id); }} aria-label={`Edit ${p.label}`} className="size-9 grid place-items-center rounded-[8px] hover:bg-[#edf6fa]"><Pencil className="size-4" /></button>
                  <button onClick={() => setDel(p)} aria-label={`Delete ${p.label}`} className="size-9 grid place-items-center rounded-[8px] hover:bg-[#fbe9e4] text-[#a0533d]"><Trash2 className="size-4" /></button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog open={!!del} title="Delete this place?" body={`"${del?.label}" will be removed from your saved places.`} confirmLabel="Delete"
        danger onConfirm={() => void remove()} onClose={() => setDel(null)} />
    </div>
  );
}
