/** Place field with real suggestions while typing (Photon / Open-Meteo geocoding), full address search on Enter
 * (OpenStreetMap Nominatim, which does not allow autocomplete) and "use my location" via the browser. */
import { Loader2, LocateFixed, MapPin, Search } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { api } from "../../services/api";
import type { GeoSearchResult, PlaceRef } from "../../types/api";

interface Props {
  label: string;
  placeholder: string;
  value: PlaceRef | null;
  onChange: (p: PlaceRef | null) => void;
  accent: string;           // dot colour (start / destination)
  allowLocate?: boolean;
  autoFocus?: boolean;
}

function toPlace(r: GeoSearchResult): PlaceRef {
  return { name: r.name, display_name: r.display_name, lat: r.lat, lon: r.lon, country: r.country, region: r.region, source: r.source };
}

export default function PlaceInput({ label, placeholder, value, onChange, accent, allowLocate, autoFocus }: Props) {
  const id = useId();
  const [text, setText] = useState(value?.name ?? "");
  const [items, setItems] = useState<GeoSearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [src, setSrc] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);
  useEffect(() => { setText(value?.name ?? ""); }, [value?.name, value?.lat]);

  const suggest = (q: string) => {
    if (timer.current) clearTimeout(timer.current);
    if (q.trim().length < 3) { setItems([]); setOpen(false); return; }
    timer.current = setTimeout(async () => {
      const n = ++seq.current;
      setBusy(true); setMsg(null);
      try {
        const r = await api.suggest(q.trim());
        if (n !== seq.current) return;
        setItems(r.results); setSrc(r.source); setOpen(true); setHi(-1);
        if (!r.results.length) setMsg("No suggestions. Press Enter to search addresses.");
      } catch { if (n === seq.current) setMsg("Suggestions unavailable. Press Enter to search."); }
      finally { if (n === seq.current) setBusy(false); }
    }, 350);
  };
  const fullSearch = async () => {
    if (text.trim().length < 2) return;
    if (timer.current) clearTimeout(timer.current);
    const n = ++seq.current;
    setBusy(true); setMsg(null);
    try {
      const r = await api.geo.search(text.trim());
      if (n !== seq.current) return;
      setItems(r.results); setSrc(r.source); setOpen(true); setHi(r.results.length ? 0 : -1);
      if (!r.results.length) setMsg("No places found. Try a nearby town or landmark.");
    } catch (e) { setMsg(e instanceof Error ? e.message : "Search failed"); } finally { if (n === seq.current) setBusy(false); }
  };
  const pick = (r: GeoSearchResult) => { onChange(toPlace(r)); setText(r.name); setOpen(false); setItems([]); };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setHi((h) => Math.min(items.length - 1, h + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); if (open && hi >= 0 && items[hi]) pick(items[hi]); else void fullSearch(); }
    else if (e.key === "Escape") setOpen(false);
  };
  const locate = () => {
    if (!navigator.geolocation) { setMsg("Your browser does not share location."); return; }
    setBusy(true); setMsg(null);
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const { latitude: lat, longitude: lon } = pos.coords;
      let name = "My location";
      try { const r = await api.geo.reverse(lat, lon); if (r?.result?.name) name = `My location (${r.result.name})`; } catch { /* keep generic name */ }
      onChange({ name, lat, lon, source: "browser-geolocation" });
      setText(name); setBusy(false);
    }, (err) => { setBusy(false); setMsg(err.code === 1 ? "Location permission was denied." : "Your location could not be found."); },
    { enableHighAccuracy: false, timeout: 10000 });
  };

  return (
    <div className="relative">
      <label htmlFor={id} className="text-[13px] font-semibold text-[#3c5263]">{label}</label>
      <div className="field mt-1 flex items-center gap-2 px-3 h-14">
        <span className="size-3 rounded-full shrink-0" style={{ background: accent }} aria-hidden />
        <input id={id} value={text} autoFocus={autoFocus} placeholder={placeholder} autoComplete="off" role="combobox"
          aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list"
          onChange={(e) => { setText(e.target.value); if (value) onChange(null); suggest(e.target.value); }}
          onKeyDown={onKey} onFocus={() => items.length && setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
          className="flex-1 min-w-0 bg-transparent text-[16px] text-[#172b3a] caret-[#172b3a] outline-none placeholder:text-[#718096] placeholder:opacity-100" />
        {busy ? <Loader2 className="size-5 animate-spin text-turquoise" /> :
          <button type="button" onClick={() => void fullSearch()} title="Search addresses" aria-label={`Search ${label.toLowerCase()}`} className="text-[#5b6b7a] hover:text-[#172b3a]"><Search className="size-5" /></button>}
        {allowLocate && <button type="button" onClick={locate} title="Use my current location" aria-label="Use my current location" className="text-[#5b6b7a] hover:text-[#0f9f94]"><LocateFixed className="size-5" /></button>}
      </div>
      {msg && <div className="text-xs text-[#4a5d6c] mt-1" role="status">{msg}</div>}
      {open && items.length > 0 && (
        <ul id={`${id}-list`} role="listbox" className="absolute z-30 left-0 right-0 mt-1 bg-white text-[#172b3a] rounded-[10px] shadow-xl border border-[#d4dde4] overflow-hidden max-h-80 overflow-y-auto">
          {items.map((r, i) => (
            <li key={`${r.lat},${r.lon},${i}`} role="option" aria-selected={i === hi}>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(r)}
                className={`w-full text-left px-3 py-2.5 flex gap-3 items-start text-[#172b3a] ${i === hi ? "bg-[#dff4f5]" : "hover:bg-[#eef8f9]"}`}>
                <MapPin className="size-4 mt-1 text-[#5b6b7a] shrink-0" />
                <span className="min-w-0"><span className="block font-medium text-[#172b3a]">{r.name}</span><span className="block text-xs text-[#4a5d6c] truncate">{r.display_name}</span></span>
              </button>
            </li>
          ))}
          <li className="px-3 py-1.5 text-[11px] text-[#5b6b7a] border-t border-[#e6ecf0]">
            {src === "nominatim" ? "Search by © OpenStreetMap (Nominatim)" : src === "photon" ? "Suggestions by Photon · © OpenStreetMap" : "Suggestions by Open-Meteo / GeoNames"}
          </li>
        </ul>
      )}
    </div>
  );
}
