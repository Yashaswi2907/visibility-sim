import { ArrowUpDown, CalendarClock, Clock, Loader2, Navigation, Star } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../../services/api";
import { toast } from "../../store";
import type { PlaceRef, SavedPlace, SimulationRecord } from "../../types/api";
import PlaceInput from "./PlaceInput";

/** Start + destination + departure → POST /api/routes/analyze. Minimal on purpose. */
export default function RouteForm({ onStarted, initial, compact, dark, flat }: {
  onStarted: (sim: SimulationRecord) => void;
  initial?: { origin?: PlaceRef | null; destination?: PlaceRef | null };
  compact?: boolean;
  dark?: boolean;
  flat?: boolean;
}) {
  const [origin, setOrigin] = useState<PlaceRef | null>(initial?.origin ?? null);
  const [dest, setDest] = useState<PlaceRef | null>(initial?.destination ?? null);
  const [when, setWhen] = useState<"now" | "later">("now");
  const [at, setAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const swap = () => { setOrigin(dest); setDest(origin); };
  const go = async () => {
    setErr(null);
    if (!origin || !dest) { setErr("Choose a starting point and a destination from the suggestions."); return; }
    if (when === "later" && !at) { setErr("Choose a departure date and time."); return; }
    setBusy(true);
    try {
      const s = await api.routes.analyze({ origin, destination: dest, departure: when === "now" ? "now" : at });
      onStarted(s);
    } catch (e) {
      const m = e instanceof Error ? e.message : "Could not start the analysis";
      setErr(m); toast.error(m);
    } finally { setBusy(false); }
  };
  return (
    <div className={`text-[#102747] ${dark ? "rounded-[16px] bg-white shadow-[0_20px_60px_-20px_rgba(11,27,46,0.45)]" : flat ? "" : "rounded-[16px] bg-white border border-[#c9dbef]"} ${flat ? "" : compact ? "p-4" : "p-5 md:p-6"}`}>
      <div className="relative grid gap-3">
        <PlaceInput label="Starting point" placeholder="Where are you starting from?" value={origin} onChange={setOrigin} accent="#397bc4" allowLocate />
        <button type="button" onClick={swap} aria-label="Swap start and destination" title="Swap"
          className="absolute right-[4.5rem] top-[68px] z-10 size-8 rounded-full bg-white border border-[#93aecf] text-[#102747] grid place-items-center shadow-sm hover:border-[#397bc4]"><ArrowUpDown className="size-4" /></button>
        <PlaceInput label="Destination" placeholder="Where do you want to go?" value={dest} onChange={setDest} accent="#397bc4" />
      </div>
      <SavedPlaceChips onPick={(pl) => { if (!origin) setOrigin(pl); else setDest(pl); }} />
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <div role="radiogroup" aria-label="Departure" className="flex bg-[#e8eff3] rounded-[10px] p-1">
          <button type="button" role="radio" aria-checked={when === "now"} onClick={() => setWhen("now")} className={`h-9 px-4 rounded-[8px] text-sm font-medium flex items-center gap-1.5 ${when === "now" ? "bg-white text-[#102747] shadow-sm" : "text-[#3e5373]"}`}><Clock className="size-4" />Leave now</button>
          <button type="button" role="radio" aria-checked={when === "later"} onClick={() => setWhen("later")} className={`h-9 px-4 rounded-[8px] text-sm font-medium flex items-center gap-1.5 ${when === "later" ? "bg-white text-[#102747] shadow-sm" : "text-[#3e5373]"}`}><CalendarClock className="size-4" />Choose time</button>
        </div>
        {when === "later" && (
          <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} aria-label="Departure date and time"
            className="field h-10 px-3 text-sm" />
        )}
      </div>
      {when === "later" && <p className="text-[12px] text-[#3e5373] mt-1.5">Local time at the starting point. Up to about 4 days ahead uses the forecast. A date at least 2 days ago replays past weather.</p>}
      {err && <p role="alert" className="text-sm text-[#b8361f] mt-3">{err}</p>}
      <button onClick={go} disabled={busy}
        className="mt-4 w-full h-14 rounded-[10px] bg-dawn text-white text-[16px] font-bold tracking-[0.06em] uppercase flex items-center justify-center gap-2 active:scale-[0.99] transition disabled:opacity-60">
        {busy ? <Loader2 className="size-5 animate-spin" /> : <Navigation className="size-5" />}Find safest route
      </button>
    </div>
  );
}


/** Saved places (Home, Work, ...): one tap fills the start, then the destination. */
function SavedPlaceChips({ onPick }: { onPick: (p: PlaceRef) => void }) {
  const [places, setPlaces] = useState<SavedPlace[]>([]);
  useEffect(() => { api.places.list().then((r) => setPlaces(r.items)).catch(() => setPlaces([])); }, []);
  if (!places.length) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm" aria-label="Saved places">
      <span className="text-[#4b5f7d] flex items-center gap-1"><Star className="size-3.5" />Saved:</span>
      {places.slice(0, 6).map((p) => (
        <button key={p.id} type="button" onClick={() => onPick({ name: p.name, lat: p.lat, lon: p.lon, source: "saved" })} title={p.name}
          className="h-8 px-3 rounded-full bg-[#edf6fa] border border-[#a9c8e9] text-[#102747] hover:border-[#397bc4] btn-lift">{p.label}</button>
      ))}
    </div>
  );
}
