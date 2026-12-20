import { AnimatePresence, motion } from "framer-motion";
import { CalendarClock, Check, CircleDot, Clock, Crosshair, Loader2, MapPin, Moon, RotateCcw, Sun, Sunrise } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ErrorBox } from "../../components/common/ui";
import type { RegionDef } from "../../types/api";
import CheckResults from "../../components/user/CheckResults";
import { Panel, PlaceSearch, useCurrentCheck } from "../../components/user/simple";
import { usePoll } from "../../hooks/useAsync";
import { api } from "../../services/api";
import { toast, useUi } from "../../store";
import type { PlaceRef, WhenChoice } from "../../types/api";

const GeoMap = lazy(() => import("../../components/geo/GeoMap"));
const WinterScene = lazy(() => import("../../components/route/WinterScene"));

type Area = "nearby" | "small" | "large";
const AREAS: { v: Area; title: string; text: string }[] = [
  { v: "nearby", title: "Nearby", text: "The streets right around this place" },
  { v: "small", title: "Small area", text: "A neighbourhood or a small town" },
  { v: "large", title: "Larger area", text: "A wider district, or a city centre with its main roads" },
];
const WHENS: { v: WhenChoice; title: string; text: string; icon: typeof Sun }[] = [
  { v: "now", title: "Current conditions", text: "Now and the next 6 hours", icon: Sun },
  { v: "next_hours", title: "Next few hours", text: "Now and the next 12 hours", icon: Clock },
  { v: "tomorrow", title: "Tomorrow", text: "Midnight to noon, when fog is most common", icon: Sunrise },
  { v: "custom", title: "Choose a date and time", text: "Up to 3 days ahead, or replay past weather", icon: CalendarClock },
];
const PRACTICE: { id: string; title: string; text: string; icon: typeof Moon }[] = [
  { id: "dense-winter-fog", title: "Foggy conditions", text: "Saturated, almost windless air: fog forms widely and stays.", icon: Moon },
  { id: "mountain-winter", title: "Heavy winter weather", text: "Mountain roads, cold air, gusty wind and wet roads.", icon: CircleDot },
  { id: "moving-fog-front", title: "Changing wind conditions", text: "A fog bank is pushed across the roads by the wind.", icon: Clock },
  { id: "clear-to-fog", title: "Clear evening turning foggy", text: "Clear air cools overnight until fog forms.", icon: Sunrise },
];

function tomorrowStart() {
  const d = new Date(Date.now() + 864e5);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T00:00`;
}

function Choice({ active, onClick, title, text, icon: Icon }: { active: boolean; onClick: () => void; title: string; text: string; icon?: typeof Sun }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active}
      className={`text-left p-4 rounded-[6px] border-2 transition-colors min-h-[84px] ${active ? "border-forest bg-mint/35" : "border-ink/10 bg-white hover:border-ink/30"}`}>
      <div className="flex items-center gap-2 font-medium">{Icon && <Icon className="size-4 opacity-70" />}{title}{active && <Check className="size-4 ml-auto text-forest" />}</div>
      <div className="text-sm opacity-65 mt-1">{text}</div>
    </button>
  );
}

const STEPS = ["Request received", "Getting real roads and weather for the area", "Estimating fog, visibility and road safety", "Results ready"];

const TIPS = [
  "Fog makes it harder to judge distance and speed, so hazards appear closer than they seem.",
  "In fog, use low beams. High beams reflect off the fog and reduce what you can see.",
  "Radiation fog usually forms on clear, calm nights and often clears a few hours after sunrise.",
  "Keep a bigger gap to the vehicle ahead when visibility drops.",
];

function Progress({ status, startedAt, error, onRetry }: { status: string; startedAt: number; error: string | null; onRetry: () => void }) {
  const [now, setNow] = useState(Date.now());
  const [tip, setTip] = useState(0);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); const u = setInterval(() => setTip((x) => (x + 1) % TIPS.length), 8000); return () => { clearInterval(t); clearInterval(u); }; }, []);
  const stage = status === "QUEUED" ? 1 : status === "RUNNING" ? 2 : status === "COMPLETED" ? 4 : 1;
  const failed = status === "FAILED" || status === "CANCELLED";
  return (
    <div className="relative overflow-hidden rounded-[22px] bg-night text-white min-h-[460px]">
      <Suspense fallback={null}><WinterScene className="absolute inset-0 opacity-80" dense /></Suspense>
      <div className="absolute inset-0 bg-gradient-to-r from-[#0b1b2e]/95 via-[#0b1b2e]/70 to-transparent" />
      <div className="relative p-6 md:p-10 max-w-xl">
        <h2 className="font-display text-3xl">{failed ? "The check could not be completed" : "Checking road conditions…"}</h2>
        <p className="text-white/70 mt-1">Loading real roads and weather, then estimating fog and visibility.</p>
        <ol className="space-y-3 mt-6" aria-live="polite">
          {STEPS.map((s, i) => {
            const done = i < stage - (stage === 4 ? 0 : 1) || i === 0;
            const active = !failed && i === stage - 1 && stage < 4;
            return (
              <li key={s} className={`flex items-center gap-3 ${!done && !active ? "opacity-45" : ""}`}>
                <span className={`size-8 rounded-full grid place-items-center ${done ? "bg-turquoise text-forest" : active ? "ring-2 ring-mint" : "ring-1 ring-white/25"}`}>
                  {done ? <Check className="size-4" /> : active ? <Loader2 className="size-4 animate-spin text-mint" /> : i + 1}
                </span>
                <span className={active ? "font-semibold" : ""}>{s}</span>
              </li>
            );
          })}
        </ol>
        {!failed && <p className="text-sm text-white/60 mt-5">{Math.round((now - startedAt) / 1000)} s so far · live data usually takes under a minute.</p>}
        {!failed && <p className="mt-5 rounded-[14px] bg-white/10 border border-white/15 p-4 text-[15px]"><span className="block text-xs uppercase tracking-wider text-sunrise mb-1">Did you know?</span>{TIPS[tip]}</p>}
        {failed && (
          <div className="mt-5 space-y-3">
            <div className="p-3 rounded bg-coral/20 border-l-4 border-coral text-sm">{error ?? "Something went wrong."}</div>
            <button onClick={onRetry} className="h-11 px-4 rounded-full bg-white text-forest flex items-center gap-2"><RotateCcw className="size-4" />Try again</button>
          </div>
        )}
      </div>
    </div>
  );
}

export default function CheckConditions() {
  const [params, setParams] = useSearchParams();
  const simId = params.get("sim");
  const setCurrent = useCurrentCheck((s) => s.set);
  const reduced = useUi((s) => s.reducedMotion);
  const [place, setPlace] = useState<PlaceRef | null>(null);
  const [pickOnMap, setPickOnMap] = useState(false);
  const [area, setArea] = useState<Area>("small");
  const [when, setWhen] = useState<WhenChoice>("now");
  const [custom, setCustom] = useState("");
  const [submitErr, setSubmitErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [started, setStarted] = useState(0);
  const [failure, setFailure] = useState<{ status: string; error: string | null } | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const autoQ = params.get("q");

  const { sim } = usePoll(pending, (s) => {
    if (s.status === "COMPLETED") {
      setPending(null); setCurrent(s.id); setParams({ sim: s.id }); toast.success("Road conditions are ready");
    } else { setFailure({ status: s.status, error: s.error ?? null }); setPending(null); }
  });
  useEffect(() => { if (simId) setCurrent(simId); }, [simId, setCurrent]);

  const run = async () => {
    if (!place) { toast.error("Choose a place first"); return; }
    if (when === "custom" && !custom) { toast.error("Choose a date and time"); return; }
    setBusy(true); setSubmitErr(null); setFailure(null);
    try {
      const s = await api.checks.start({ place, area, when, start_local: when === "tomorrow" ? tomorrowStart() : when === "custom" ? custom : null });
      setPending(s.id); setStarted(Date.now());
      top.current?.scrollIntoView({ behavior: reduced ? "auto" : "smooth" });
    } catch (e) { setSubmitErr(e); } finally { setBusy(false); }
  };
  const practice = async (id: string, title: string) => {
    setBusy(true); setSubmitErr(null); setFailure(null);
    try {
      const s = await api.submit({ scenario_id: id, seed: 0, optimizer: "both" });
      setPending(s.id); setStarted(Date.now());
      toast.info(`Practice scenario started: ${title}`);
      top.current?.scrollIntoView({ behavior: reduced ? "auto" : "smooth" });
    } catch (e) { setSubmitErr(e); } finally { setBusy(false); }
  };
  const onMapPick = async (r: RegionDef | null) => {
    if (!r?.center) return;
    const [lat, lon] = r.center;
    let name = `Point ${lat.toFixed(4)}, ${lon.toFixed(4)}`;
    try { const rv = await api.geo.reverse(lat, lon); if (rv?.result?.name) name = rv.result.name; } catch { /* keep coordinates as the name */ }
    setPlace({ name, lat, lon, source: "map" });
  };

  if (simId) {
    return (
      <div className="max-w-6xl mx-auto">
        <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
          <div><div className="text-sm opacity-60">Check road conditions</div><h1 className="font-display text-3xl md:text-4xl">Your results</h1></div>
          <button onClick={() => { setParams({}); setFailure(null); }} className="h-11 px-4 rounded-[4px] border border-ink/25 hover:bg-white">Check another place</button>
        </div>
        <CheckResults simId={simId} />
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto" ref={top}>
      <div className="mb-6">
        <h1 className="font-display text-3xl md:text-[2.6rem] leading-tight">Check road conditions</h1>
        <p className="text-[15px] opacity-70 mt-2 max-w-2xl">Choose a place and a time. VisibilitySim loads the real roads and the weather there, then estimates fog, visibility and road safety for you.</p>
      </div>

      <AnimatePresence mode="wait">
        {(pending || failure) ? (
          <motion.div key="progress" initial={reduced ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            <Progress status={failure?.status ?? sim?.status ?? "QUEUED"} startedAt={started} error={failure?.error ?? null}
              onRetry={() => { setFailure(null); }} />
          </motion.div>
        ) : (
          <motion.div key="form" className="space-y-5" initial={reduced ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            <Panel kicker="Step 1" title="Where are you going?">
              <PlaceSearch onPick={(p) => { setPlace(p); setPickOnMap(false); }} autoQuery={autoQ} />
              <div className="flex flex-wrap items-center gap-3 mt-3">
                {place && <span className="inline-flex items-center gap-2 bg-mint/40 border border-forest/20 rounded-full px-3 py-1.5 text-sm"><MapPin className="size-4" />{place.name}</span>}
                <button type="button" onClick={() => setPickOnMap((v) => !v)} className="text-sm underline underline-offset-4 flex items-center gap-1.5"><Crosshair className="size-4" />{pickOnMap ? "Hide map" : "Or choose on the map"}</button>
              </div>
              {pickOnMap && (
                <div className="relative h-[340px] mt-3 rounded overflow-hidden">
                  <Suspense fallback={null}>
                    <GeoMap simple className="absolute inset-0 h-full w-full" showLayerControl={false}
                      focus={place ? { lat: place.lat, lon: place.lon, zoom: 12, nonce: 1 } : { lat: 28.6139, lon: 77.209, zoom: 5, nonce: 0 }}
                      marker={place ? { lat: place.lat, lon: place.lon, label: place.name } : null}
                      draw={{ mode: "circle", radiusM: 800, clearNonce: 0, onChange: onMapPick }} />
                  </Suspense>
                </div>
              )}
            </Panel>

            <Panel kicker="Step 2" title="How much area?">
              <div className="grid sm:grid-cols-3 gap-3">{AREAS.map((a) => <Choice key={a.v} active={area === a.v} onClick={() => setArea(a.v)} title={a.title} text={a.text} />)}</div>
            </Panel>

            <Panel kicker="Step 3" title="When are you travelling?">
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">{WHENS.map((w) => <Choice key={w.v} active={when === w.v} onClick={() => setWhen(w.v)} title={w.title} text={w.text} icon={w.icon} />)}</div>
              {when === "custom" && (
                <div className="mt-4 flex flex-wrap items-end gap-3">
                  <label className="text-sm">Date and time (local time at the place)
                    <input type="datetime-local" value={custom} onChange={(e) => setCustom(e.target.value)} className="field block mt-1 h-11 px-3" />
                  </label>
                  <p className="text-xs opacity-60 max-w-sm">Future times use the weather forecast (up to about 3 days ahead). Dates at least 2 days in the past replay the recorded weather.</p>
                </div>
              )}
            </Panel>

            {submitErr !== null && <ErrorBox error={submitErr} />}
            <button onClick={run} disabled={busy || !place}
              className="w-full h-16 rounded-[6px] bg-burnt text-white font-display text-xl tracking-wide uppercase hover:brightness-110 disabled:opacity-50 flex items-center justify-center gap-3 shadow-sm">
              {busy ? <Loader2 className="size-6 animate-spin" /> : null}Check road conditions
            </button>
            {!place && <p className="text-sm opacity-60 text-center -mt-2">Search for a place in step 1 to continue.</p>}

            <Panel kicker="Just exploring?" title="Try a winter scenario">
              <p className="text-sm opacity-70 mb-3">Practice scenarios use made-up roads and weather to show how fog behaves. They are not real places.</p>
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {PRACTICE.map((p) => <Choice key={p.id} active={false} onClick={() => practice(p.id, p.title)} title={p.title} text={p.text} icon={p.icon} />)}
              </div>
              <p className="text-xs opacity-60 mt-3">To replay real past weather, choose <b>Choose a date and time</b> above and pick a past date.</p>
            </Panel>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

