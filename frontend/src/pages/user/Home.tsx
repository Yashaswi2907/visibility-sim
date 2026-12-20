import { motion } from "framer-motion";
import { ArrowRight, Bookmark, CloudFog, Mountain } from "lucide-react";
import { lazy, Suspense, useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import RouteForm from "../../components/route/RouteForm";
import { LEVEL_COLOR } from "../../components/route/RouteMap";
import { useAsync, useCompletedSimulations } from "../../hooks/useAsync";
import { api } from "../../services/api";
import { useAuth, useUi } from "../../store";
import type { Level } from "../../types/api";

const WinterScene = lazy(() => import("../../components/route/WinterScene"));

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

/** General winter-driving knowledge (not data about the user's route). One per visit. */
const INSIGHTS = [
  { t: "Fog is usually worst just before sunrise.", d: "Radiation fog forms on clear, calm nights as the ground cools, and often clears a few hours after the sun is up. Leaving a little later can make a real difference." },
  { t: "Valleys and river crossings fog first.", d: "Cold air drains downhill and collects in low ground, so a road can be clear on the ridge and in thick fog a few hundred metres lower." },
  { t: "Use low beams in fog.", d: "High beams reflect off the water droplets and reduce what you can see. Low beams and fog lights put the light under the fog." },
];

const lvlLabel: Record<Level, string> = { low: "Low", moderate: "Moderate", high: "High", critical: "Critical" };

export default function Home() {
  const user = useAuth((s) => s.user)!;
  const nav = useNavigate();
  const reduced = useUi((s) => s.reducedMotion);
  const list = useCompletedSimulations();
  const trips = useAsync(() => api.trips.list(), []);
  const routes = (list.data ?? []).filter((s) => s.config.mode === "route").slice(0, 4);
  const insight = useMemo(() => INSIGHTS[new Date().getDate() % INSIGHTS.length], []);

  return (
    <div className="max-w-[1400px] mx-auto">
      {/* ------------------------------------------------ plan a journey */}
      <motion.section initial={reduced ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
        className="grid lg:grid-cols-[minmax(0,540px)_1fr] bg-white rounded-[18px] border border-[#d9e2e8] overflow-hidden">
        <div className="p-6 md:p-9 text-[#172b3a]">
          <p className="text-[15px] text-[#4a5d6c]">{greeting()}, {user.name.split(" ")[0]}.</p>
          <h1 className="font-display text-[40px] md:text-[48px] leading-[1.0] mt-2">Where are you<br />driving to?</h1>
          <p className="text-[15.5px] text-[#4a5d6c] mt-3 max-w-md">We compare the available routes and recommend the one with the lowest estimated winter-related risk for your departure time.</p>
          <div className="mt-7"><RouteForm flat onStarted={(s) => nav(`/user/route?sim=${s.id}`)} /></div>
        </div>
        <div className="relative min-h-[320px] lg:min-h-0 bg-forest text-ivory">
          <Suspense fallback={null}><WinterScene className="absolute inset-0" /></Suspense>
          <div className="absolute inset-x-0 bottom-0 p-6 md:p-8 bg-gradient-to-t from-[#0b1b2e] via-[#0b1b2e]/80 to-transparent">
            <p className="font-display text-[26px] leading-tight max-w-md">Winter roads. Smarter routes. Better-informed journeys.</p>
            <ol className="mt-4 grid sm:grid-cols-3 gap-3 text-[13px] text-ivory/80">
              <li><span className="block text-mint font-semibold">1 · Routes</span>Real alternatives from OpenStreetMap routing</li>
              <li><span className="block text-mint font-semibold">2 · Weather</span>Forecast along each route, at the time you'll be there</li>
              <li><span className="block text-mint font-semibold">3 · Risk</span>Modelled fog, visibility and road risk per section</li>
            </ol>
          </div>
        </div>
      </motion.section>

      {/* ------------------------------------------------ journeys */}
      <div className="grid lg:grid-cols-[1.6fr_1fr] gap-x-10 gap-y-8 mt-10">
        <section>
          <div className="flex items-baseline justify-between border-b border-[#d9e2e8] pb-2">
            <h2 className="font-display text-[22px]">Recent journeys</h2>
            <Link to="/user/results" className="text-sm text-[#0b7f77] font-medium hover:underline">All saved results</Link>
          </div>
          {list.loading && !list.data ? <p className="text-[#4a5d6c] py-4">Loading…</p> : routes.length === 0 ? (
            <p className="text-[#4a5d6c] py-4">Your route comparisons will appear here after your first search.</p>
          ) : (
            <ul>
              {routes.map((s) => {
                const sm = s.summary as { recommended?: string; recommended_level?: Level; departure_local?: string; routes?: number } | null;
                const lvl = sm?.recommended_level;
                return (
                  <li key={s.id} className="border-b border-[#e6ecf0]">
                    <Link to={`/user/route?sim=${s.id}`} className="grid grid-cols-[1fr_auto_auto] items-center gap-4 py-3.5 group">
                      <span className="min-w-0">
                        <span className="block font-semibold truncate group-hover:text-[#0b7f77]">{s.scenario_name}</span>
                        <span className="block text-[13px] text-[#5b6b7a]">Departure {sm?.departure_local?.replace("T", " ") ?? "—"} · {sm?.routes ?? "?"} route{sm?.routes === 1 ? "" : "s"} compared</span>
                      </span>
                      <span className="text-[13px] text-right"><span className="block text-[#5b6b7a]">Recommended</span><span className="font-semibold">{sm?.recommended ?? "—"}</span></span>
                      <span className="flex items-center gap-1.5 text-[13px] font-semibold w-24 justify-end">
                        {lvl && <span className="size-2.5 rounded-full" style={{ background: LEVEL_COLOR[lvl] }} />}{lvl ? lvlLabel[lvl] : ""}<ArrowRight className="size-4 text-[#93a4b4] ml-1" />
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <aside className="space-y-8">
          <section>
            <div className="flex items-baseline justify-between border-b border-[#d9e2e8] pb-2">
              <h2 className="font-display text-[22px]">Saved journeys</h2>
              <Link to="/user/trips" className="text-sm text-[#0b7f77] font-medium hover:underline">My trips</Link>
            </div>
            {(trips.data?.items ?? []).length === 0 ? (
              <p className="text-[#4a5d6c] py-3 text-[15px]">Save a journey from its results to re-check it before you leave.</p>
            ) : (
              <ul>{trips.data!.items.slice(0, 3).map((t) => (
                <li key={t.id}><Link to="/user/trips" className="flex items-center gap-3 py-3 border-b border-[#e6ecf0] hover:text-[#0b7f77]">
                  <Bookmark className="size-4 text-[#5b6b7a]" /><span className="flex-1 truncate font-medium">{t.name}</span>
                  <span className="text-[13px] text-[#5b6b7a]">{t.analyses.length} check{t.analyses.length === 1 ? "" : "s"}</span></Link></li>
              ))}</ul>
            )}
          </section>

          <Link to="/user/check" className="flex items-center gap-4 group">
            <span className="size-11 rounded-[10px] bg-[#e3f4f5] grid place-items-center"><Mountain className="size-5 text-[#0b7f77]" /></span>
            <span className="flex-1"><span className="block font-semibold group-hover:text-[#0b7f77]">Check road conditions around one place</span>
              <span className="block text-[13px] text-[#5b6b7a]">Fog and visibility on the roads near a town or address</span></span>
            <ArrowRight className="size-4 text-[#93a4b4]" />
          </Link>

          <section className="border-l-[3px] border-[#d94f0b] pl-4">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-[#b8430a]"><CloudFog className="size-4" />Winter driving note</div>
            <p className="font-semibold mt-1">{insight.t}</p>
            <p className="text-[14.5px] text-[#4a5d6c] mt-1 leading-relaxed">{insight.d}</p>
          </section>
        </aside>
      </div>
      <p className="text-[13px] text-[#5b6b7a] mt-10">Recommendations are model estimates from available weather data, not guarantees. Always follow official road advisories.</p>
    </div>
  );
}
