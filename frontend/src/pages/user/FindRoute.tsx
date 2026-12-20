import { Compass, Mountain, Navigation } from "lucide-react";
import { lazy, Suspense } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Loading } from "../../components/common/ui";
import AnalysisExperience from "../../components/route/AnalysisExperience";
import RouteForm from "../../components/route/RouteForm";
import RouteResults from "../../components/route/RouteResults";
import { useAsync } from "../../hooks/useAsync";
import { api } from "../../services/api";
import { toast } from "../../store";
import type { PlaceRef, RouteAnalysis } from "../../types/api";

const WinterScene = lazy(() => import("../../components/route/WinterScene"));

export async function saveTrip(a: RouteAnalysis, nav: (to: string) => void) {
  try {
    await api.trips.create({ origin: a.origin, destination: a.destination, analysis_id: a.simulation.id });
    toast.success("Trip saved to My Trips");
    nav("/user/journeys?tab=saved");
  } catch (e) { toast.error(e instanceof Error ? e.message : "Could not save the trip"); }
}

export default function FindRoute() {
  const [params, setParams] = useSearchParams();
  const simId = params.get("sim");
  const nav = useNavigate();
  const loc = useLocation();
  const sim = useAsync(() => (simId ? api.simulation(simId) : Promise.resolve(null)), [simId]);
  const recent = useAsync(() => api.history({ page_size: 50 }).then((p) => p.items.filter((s) => s.config.mode === "route").slice(0, 4)), []);

  if (simId) {
    if (!sim.data) return <Loading />;
    if (sim.data.status === "COMPLETED") return <div className="max-w-[1500px] mx-auto"><RouteResults simId={simId} onSaveTrip={(a) => saveTrip(a, nav)} onNew={() => setParams({})} /></div>;
    return (
      <div className="max-w-[1500px] mx-auto">
        <AnalysisExperience simId={simId} title={sim.data.scenario_name} onDone={() => sim.reload()} onRetry={() => setParams({})} />
      </div>
    );
  }

  return (
    <div className="max-w-[1500px] mx-auto space-y-6">
      <section className="relative overflow-hidden rounded-[24px] bg-night text-white">
        <Suspense fallback={null}><WinterScene className="absolute inset-0 opacity-80" /></Suspense>
        <div className="absolute inset-0 bg-gradient-to-r from-[#102747] via-[#102747]/80 to-[#102747]/10" />
        <div className="relative grid lg:grid-cols-[1fr_480px] gap-8 p-6 md:p-10 items-center min-h-[560px]">
          <div>
            <div className="text-mint text-sm font-medium flex items-center gap-2"><Compass className="size-4" />Find your safest route</div>
            <h1 className="font-display text-4xl md:text-5xl leading-[1.05] mt-3 text-glow">Compare every route.<br />Take the one with the<br /><span className="text-sunrise">lowest winter risk.</span></h1>
            <p className="text-white/75 mt-4 max-w-xl">We take the route alternatives from the routing service, check weather, fog and estimated visibility along each one for the time you'll actually be there, and rank them.</p>
            <ul className="mt-6 grid sm:grid-cols-3 gap-3 max-w-2xl text-sm">
              {[["Real routes", "Alternatives from a routing service on OpenStreetMap data"], ["Real weather", "Open-Meteo forecast or past weather along the way"], ["Modelled fog", "Visibility and risk at your arrival time on each section"]].map(([a, b]) => (
                <li key={a} className="rounded-[14px] bg-white/10 border border-white/15 p-3"><div className="font-semibold">{a}</div><div className="text-white/65 text-xs mt-0.5">{b}</div></li>
              ))}
            </ul>
          </div>
          <RouteForm dark initial={(loc.state as { origin?: PlaceRef; destination?: PlaceRef } | null) ?? undefined} onStarted={(s) => setParams({ sim: s.id })} />
        </div>
      </section>

      <div className="grid md:grid-cols-[1fr_auto] gap-4 items-start">
        {recent.data && recent.data.length > 0 && (
          <section>
            <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-ink/55 mb-2">Recent searches</h2>
            <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">
              {recent.data.map((s) => (
                <Link key={s.id} to={`/user/route?sim=${s.id}`} className="rounded-[14px] bg-white border border-ink/10 p-4 hover:border-turquoise">
                  <div className="font-medium flex items-center gap-2"><Navigation className="size-4 text-sunrise" />{s.scenario_name}</div>
                  <div className="text-xs text-ink/55 mt-1">{s.status === "COMPLETED" ? `Recommended: ${(s.summary as { recommended?: string } | null)?.recommended ?? "—"}` : s.status.toLowerCase()} · {new Date(s.created_at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</div>
                </Link>
              ))}
            </div>
          </section>
        )}
        <Link to="/user/check" className="rounded-[14px] bg-white border border-ink/10 p-4 hover:border-turquoise flex gap-3 items-center max-w-sm">
          <Mountain className="size-8 text-turquoise shrink-0" />
          <span><span className="block font-medium">Not travelling far?</span><span className="block text-xs text-ink/60">Check the roads around a single place instead.</span></span>
        </Link>
      </div>
    </div>
  );
}
