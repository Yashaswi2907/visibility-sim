import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight, BarChart3, Box, CloudSun, Cloudy, Compass, Cpu, FileText, History, Map as MapIcon, Menu, Mountain,
  Network, Radar, Route as RouteIcon, ShieldCheck, Sigma, Waves, X,
} from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import TiltCard from "../../components/common/TiltCard";
import { Logo } from "../../components/layout/Layouts";
import AwsShowcase from "../../components/public/AwsShowcase";
import { useAuth, useUi } from "../../store";

const WinterScene = lazy(() => import("../../components/route/WinterScene"));
export const GITHUB_URL = "https://github.com/Yashaswi2907/visibility-sim";
function Github({ className = "" }: { className?: string }) {
  return <svg viewBox="0 0 16 16" className={className} fill="currentColor" aria-hidden><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" /></svg>;
}

const SECTIONS = [
  ["top", "Home"], ["how", "How it works"], ["features", "Features"], ["technology", "Technology"], ["aws", "AWS integration"], ["about", "About"],
] as const;

/** Highlights the nav item of the section currently in view. */
function useActiveSection() {
  const [active, setActive] = useState("top");
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver((entries) => {
      const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
      if (vis) setActive(vis.target.id);
    }, { rootMargin: "-40% 0px -50% 0px", threshold: [0, 0.25, 0.5] });
    SECTIONS.forEach(([id]) => { const el = document.getElementById(id); if (el) obs.observe(el); });
    return () => obs.disconnect();
  }, []);
  return active;
}

function Nav() {
  const active = useActiveSection();
  const user = useAuth((s) => s.user);
  const [open, setOpen] = useState(false);
  const home = user ? (user.role === "ADMIN" ? "/admin/dashboard" : "/user/dashboard") : null;
  return (
    <header className="fixed top-3 inset-x-3 z-40">
      <div className="max-w-[1240px] mx-auto frost rounded-[14px] h-14 px-4 flex items-center justify-between shadow-[0_10px_30px_-18px_rgb(16_39_71/0.5)]">
        <Logo />
        <nav aria-label="Sections" className="hidden lg:flex items-center gap-1 text-[14px]">
          {SECTIONS.map(([id, label]) => (
            <a key={id} href={`#${id}`} className={`relative px-3 py-1.5 rounded-full transition-colors ${active === id ? "text-[#102747] font-semibold" : "text-[#3e5373] hover:text-[#102747]"}`}>
              {active === id && <motion.span layoutId="landing-nav" className="absolute inset-0 rounded-full bg-white border border-[#a9c8e9]" transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
              <span className="relative">{label}</span>
            </a>
          ))}
        </nav>
        <div className="hidden sm:flex items-center gap-2">
          {home ? <Link to={home} className="h-10 px-4 rounded-[10px] bg-[#397bc4] text-white font-semibold flex items-center gap-1.5 btn-lift">Open my portal<ArrowRight className="size-4" /></Link> : (<>
            <Link to="/user/login" className="h-10 px-3 rounded-[10px] text-[#102747] font-medium flex items-center hover:bg-white/70">Sign in</Link>
            <Link to="/user/register" className="h-10 px-4 rounded-[10px] bg-[#397bc4] text-white font-semibold flex items-center btn-lift">Get started</Link>
          </>)}
        </div>
        <button className="lg:hidden size-10 grid place-items-center" onClick={() => setOpen(!open)} aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open}>
          {open ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </div>
      <AnimatePresence>
        {open && (
          <motion.nav initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} aria-label="Sections (mobile)"
            className="lg:hidden max-w-[1240px] mx-auto mt-2 frost rounded-[14px] p-2 grid">
            {SECTIONS.map(([id, label]) => <a key={id} href={`#${id}`} onClick={() => setOpen(false)} className={`px-3 py-3 rounded-[10px] ${active === id ? "bg-white font-semibold" : ""}`}>{label}</a>)}
            <div className="grid grid-cols-2 gap-2 mt-2">
              <Link to="/user/login" className="h-11 rounded-[10px] border border-[#a9c8e9] bg-white grid place-items-center font-medium">Sign in</Link>
              <Link to="/user/register" className="h-11 rounded-[10px] bg-[#397bc4] text-white grid place-items-center font-semibold">Get started</Link>
            </div>
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  );
}

const STEPS = [
  { n: "01", t: "Choose your journey", d: "Enter your starting location and destination, and when you plan to leave.", icon: Compass },
  { n: "02", t: "Analyse winter conditions", d: "We retrieve the available routes and the weather along each of them for the time you'll be there.", icon: CloudSun },
  { n: "03", t: "Understand the risks", d: "Fog, visibility and winter road conditions are evaluated section by section.", icon: Radar },
  { n: "04", t: "Find a safer evaluated route", d: "Compare the alternatives and see which one has the lowest estimated winter-related risk, and why.", icon: RouteIcon },
];

const FEATURES = [
  { icon: RouteIcon, t: "Safe Winter Route Finder", d: "Two places in, an explained recommendation out: the lowest estimated winter-related risk among the evaluated routes.", big: true },
  { icon: Network, t: "Real road networks", d: "Routes from OSRM and road graphs from OpenStreetMap: real geometry, names and classes." },
  { icon: CloudSun, t: "Weather intelligence", d: "Open-Meteo forecasts and historical records along the route, at your arrival time." },
  { icon: Waves, t: "Fog & visibility modelling", d: "Fog formation, spread and clearing, with Koschmieder visibility estimates." },
  { icon: Radar, t: "Route risk analysis", d: "A 0–100 risk per section from visibility, road surface and road geometry." },
  { icon: Sigma, t: "Intelligent optimization", d: "Greedy and MILP planning of interventions under a resource budget (Admin)." },
  { icon: MapIcon, t: "Interactive map", d: "Google Maps when configured, OpenStreetMap otherwise, with a real 3D terrain view." },
  { icon: Box, t: "3D digital twin", d: "The road network with the model's fog and risk animated over time." },
  { icon: History, t: "Journey history", d: "Every comparison saved, plus journeys you re-check before leaving." },
  { icon: FileText, t: "Reports", d: "PDF reports with sources, timestamps and limitations, plus CSV and JSON." },
];

const TECH = [
  { icon: MapIcon, t: "Geospatial data", l: ["OpenStreetMap (Overpass API)", "OSRM routing", "Photon & Nominatim search", "NetworkX road graphs", "AWS Terrain Tiles + MapLibre"] },
  { icon: CloudSun, t: "Weather intelligence", l: ["Open-Meteo forecast", "Open-Meteo historical archive", "Open-Meteo elevation", "Arrival-time sampling along routes"] },
  { icon: Waves, t: "Mathematical modelling", l: ["Fog formation, diffusion & wind advection", "Koschmieder visibility", "Weighted risk index", "NumPy · SciPy"] },
  { icon: Sigma, t: "Optimization", l: ["Greedy baseline planner", "MILP via SciPy HiGHS", "Budget & capacity constraints"] },
  { icon: Box, t: "3D visualization", l: ["Three.js · React Three Fiber", "MapLibre GL 3D terrain", "Framer Motion"] },
  { icon: Cloudy, t: "Cloud infrastructure", l: ["AWS Lambda · API Gateway", "DynamoDB · S3 · CloudWatch", "AWS SAM · FastAPI + Mangum"] },
];

/** Sample journey (illustrative values, clearly labelled): lets visitors explore what a result looks like. */
const SAMPLE = [
  { name: "Route A", via: "via the valley highway", km: 186, min: 274, score: 41, level: "High", color: "#c56d43", high: 38, crit: 0, vis: "120 m",
    why: "A 38 km stretch along the river valley is where fog usually forms before sunrise." },
  { name: "Route B", via: "via the ridge road", km: 201, min: 286, score: 12, level: "Low", color: "#2fbf71", high: 0, crit: 0, vis: "2.1 km", rec: true,
    why: "It stays above the valley fog. It is 12 minutes longer but has no high-risk sections." },
];
function SampleDemo() {
  const [i, setI] = useState(1);
  const r = SAMPLE[i];
  return (
    <figure className="relative rounded-[20px] bg-white border border-[#a9c8e9] shadow-[0_30px_60px_-40px_rgb(16_39_71/0.6)] overflow-hidden">
      <figcaption className="flex items-center justify-between px-5 py-3 border-b border-[#dde9f5] text-[13px]">
        <span className="font-semibold">Sample journey · Valley Town → Hill Station</span>
        <span className="rounded-full bg-[#fbf3dc] text-[#7a5d12] px-2 py-0.5 font-semibold">Illustrative values, not live data</span>
      </figcaption>
      <div className="grid md:grid-cols-[1.2fr_1fr]">
        <svg viewBox="0 0 420 300" className="w-full bg-[#edf6fa]" role="img" aria-label="Sample map with two routes">
          {[0, 1, 2, 3, 4].map((k) => <path key={k} d={`M-10 ${60 + k * 50} C 100 ${30 + k * 52}, 180 ${100 + k * 40}, 270 ${60 + k * 46} S 400 ${50 + k * 50}, 440 ${70 + k * 44}`} fill="none" stroke="#397bc4" strokeOpacity={0.12} />)}
          <rect x="120" y="150" width="200" height="70" rx="35" fill="#bfddf7" opacity="0.7" />
          <text x="220" y="190" textAnchor="middle" fontSize="11" fill="#2c64a3" fontWeight="600">valley fog</text>
          {SAMPLE.map((s, k) => {
            const d = k === 0 ? "M60 250 C 120 230, 150 190, 220 185 S 320 150, 360 60" : "M60 250 C 70 170, 120 110, 200 100 S 320 70, 360 60";
            const on = k === i;
            return <g key={s.name} onClick={() => setI(k)} style={{ cursor: "pointer" }}>
              <path d={d} fill="none" stroke="#fff" strokeWidth={on ? 11 : 0} strokeLinecap="round" />
              <path d={d} fill="none" stroke={on ? s.color : "#7f9cc4"} strokeWidth={on ? 6 : 4} strokeDasharray={on ? undefined : "6 5"} strokeLinecap="round" />
            </g>;
          })}
          <circle cx="60" cy="250" r="10" fill="#102747" stroke="#fff" strokeWidth="3" /><text x="60" y="254" textAnchor="middle" fontSize="10" fill="#fff" fontWeight="700">A</text>
          <circle cx="360" cy="60" r="10" fill="#397bc4" stroke="#fff" strokeWidth="3" /><text x="360" y="64" textAnchor="middle" fontSize="10" fill="#fff" fontWeight="700">B</text>
        </svg>
        <div className="p-5">
          <div role="tablist" aria-label="Sample routes" className="flex gap-2">
            {SAMPLE.map((s, k) => (
              <button key={s.name} role="tab" aria-selected={k === i} onClick={() => setI(k)}
                className={`flex-1 rounded-[10px] px-3 py-2 text-left border-2 transition ${k === i ? "border-[#397bc4] bg-[#edf6fa]" : "border-[#dde9f5] hover:border-[#a9c8e9]"}`}>
                <span className="font-semibold block">{s.name}{s.rec && <span className="ml-1.5 text-[11px] bg-[#397bc4] text-white rounded-full px-1.5 py-0.5 align-middle">Recommended</span>}</span>
                <span className="text-[12px] text-[#4b5f7d]">{s.via}</span>
              </button>
            ))}
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 mt-4 text-[14px] tabular-nums">
            <dt className="text-[#4b5f7d]">Distance</dt><dd className="font-semibold">{r.km} km</dd>
            <dt className="text-[#4b5f7d]">Travel time</dt><dd className="font-semibold">{Math.floor(r.min / 60)} h {r.min % 60} min</dd>
            <dt className="text-[#4b5f7d]">Winter risk</dt><dd className="font-semibold flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{ background: r.color }} />{r.level} · {r.score}</dd>
            <dt className="text-[#4b5f7d]">High-risk road</dt><dd className="font-semibold">{r.high ? `${r.high} km` : "None"}</dd>
            <dt className="text-[#4b5f7d]">Lowest est. visibility</dt><dd className="font-semibold">{r.vis}</dd>
          </dl>
          <p className="mt-4 text-[14px] bg-[#edf6fa] rounded-[10px] p-3">{r.why}</p>
          <Link to="/user/route" className="mt-4 h-11 rounded-[10px] bg-[#397bc4] text-white font-semibold flex items-center justify-center gap-2 btn-lift">Try it with your own journey<ArrowRight className="size-4" /></Link>
        </div>
      </div>
    </figure>
  );
}

export default function Landing() {
  const reduced = useUi((s) => s.reducedMotion);
  return (
    <div className="text-[#102747] bg-winter">
      <Nav />

      {/* ------------------------------------------------ HERO */}
      <section id="top" className="relative min-h-[100svh] pt-24 overflow-hidden bg-snowmap">
        <div className="relative max-w-[1240px] mx-auto px-5 grid lg:grid-cols-[1.05fr_1fr] gap-10 items-center min-h-[calc(100svh-6rem)]">
          <motion.div initial={reduced ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }}>
            <p className="inline-flex items-center gap-2 rounded-full bg-white/80 border border-[#a9c8e9] px-3 py-1 text-[13px] font-semibold text-[#2c64a3]">
              <span className="size-2 rounded-full bg-[#397bc4]" />Winter route intelligence</p>
            <h1 className="font-display text-[44px] sm:text-[58px] xl:text-[68px] leading-[0.98] mt-5 tracking-tight">
              Winter roads are unpredictable.<br /><span className="text-[#397bc4]">Your route shouldn't be.</span></h1>
            <p className="mt-6 text-[18px] leading-relaxed max-w-xl text-[#34496a]">Find safer evaluated routes through winter conditions using real road networks, weather intelligence and predictive hazard analysis.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to="/user/route" className="h-13 py-3.5 px-6 rounded-[12px] bg-[#397bc4] text-white font-semibold text-[16px] flex items-center gap-2 btn-lift shadow-[0_14px_30px_-14px_rgb(57_123_196/0.9)]">Find My Safest Route<ArrowRight className="size-4" /></Link>
              <a href="#how" className="py-3.5 px-6 rounded-[12px] bg-white/80 border border-[#a9c8e9] font-semibold text-[16px] btn-lift">Explore How It Works</a>
            </div>
            <p className="mt-6 text-[13px] text-[#4b5f7d] max-w-lg">Recommendations are model estimates from available data. VisibilitySim supports travel decisions; it does not guarantee accident-free travel.</p>
          </motion.div>
          <div className="relative h-[420px] sm:h-[520px]">
            <div className="absolute inset-0 rounded-[28px] overflow-hidden border border-white/80 shadow-[0_40px_80px_-40px_rgb(16_39_71/0.7)]">
              <Suspense fallback={<div className="absolute inset-0 bg-[#cfe4f8]" />}><WinterScene day className="absolute inset-0" /></Suspense>
              {[0, 1.5, 3].map((d) => <span key={d} className="vring" style={{ left: "58%", top: "46%", width: 220, height: 220, marginLeft: -110, marginTop: -110, animationDelay: `${d}s` }} aria-hidden />)}
            </div>
            <div className="absolute -left-4 bottom-8 frost rounded-[14px] px-4 py-3 shadow-lg max-w-[240px]">
              <div className="text-[12px] text-[#4b5f7d]">Demonstration scene</div>
              <div className="font-semibold text-[14px]">The recommended route is traced as a vehicle drives through modelled fog.</div>
            </div>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------ HOW IT WORKS */}
      <section id="how" className="relative py-24 bg-forest text-ivory overflow-hidden">
        <div className="absolute inset-0 topo-dark" aria-hidden />
        <div className="relative max-w-[1240px] mx-auto px-5">
          <p className="text-snowlight font-semibold">How it works</p>
          <h2 className="font-display text-[38px] md:text-[46px] mt-2 max-w-2xl leading-[1.05]">From two places to an explained route, in four steps.</h2>
          <ol className="mt-14 -mx-5 px-5 md:mx-0 md:px-0 flex md:grid md:grid-cols-4 gap-5 overflow-x-auto md:overflow-visible snap-row scroll-px-5 pb-4 md:pb-0" aria-label="Steps">
            {STEPS.map((s, k) => (
              <motion.li key={s.n} initial={reduced ? false : { opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }}
                transition={{ delay: k * 0.12, duration: 0.5 }} className="shrink-0 w-[78%] sm:w-[46%] md:w-auto">
                <TiltCard glare="rgb(191 221 247 / 0.22)"
                  className="h-full rounded-[20px] border border-[#a7b8e8]/25 bg-gradient-to-b from-white/[0.09] to-white/[0.03] backdrop-blur-sm p-6 hover:border-[#bfddf7]/60">
                  <div className="flex items-center justify-between">
                    <span className="size-12 rounded-[14px] bg-[#397bc4] grid place-items-center shadow-[0_10px_24px_-10px_#397bc4]"><s.icon className="size-5 text-white" /></span>
                    <span className="font-display text-[44px] leading-none text-white/10 group-hover:text-snowlight/40 transition-colors">{s.n}</span>
                  </div>
                  <h3 className="font-display text-[22px] mt-6">{s.t}</h3>
                  <p className="text-ivory/75 mt-2 leading-relaxed">{s.d}</p>
                </TiltCard>
              </motion.li>
            ))}
          </ol>
          <p className="md:hidden text-[13px] text-ivory/55 mt-1">Swipe to see all four steps →</p>
        </div>
      </section>

      {/* ------------------------------------------------ FEATURES */}
      <section id="features" className="max-w-[1240px] mx-auto px-5 py-24">
        <div className="grid lg:grid-cols-[1fr_1.4fr] gap-10 items-end">
          <div>
            <p className="text-[#2c64a3] font-semibold">Features</p>
            <h2 className="font-display text-[38px] md:text-[46px] mt-2 leading-[1.05]">Everything behind a recommendation you can check.</h2>
          </div>
          <p className="text-[#34496a] text-[17px] leading-relaxed">Travellers get one simple screen. Behind it, the same engine powers the full road-network simulation, optimization and 3D digital twin that administrators can inspect.</p>
        </div>
        <ul className="mt-12 grid sm:grid-cols-2 lg:grid-cols-4 gap-px bg-[#c9dbef] rounded-[18px] overflow-hidden border border-[#c9dbef]">
          {FEATURES.map((f) => (
            <li key={f.t} className={`bg-[#f8fafd] p-6 ${f.big ? "sm:col-span-2 lg:row-span-2 bg-gradient-to-br from-[#e3eefa] to-[#f8fafd]" : ""}`}>
              <f.icon className={`${f.big ? "size-8" : "size-6"} text-[#397bc4]`} />
              <h3 className={`font-display mt-4 ${f.big ? "text-[28px]" : "text-[19px]"}`}>{f.t}</h3>
              <p className={`text-[#3e5373] mt-2 leading-relaxed ${f.big ? "text-[16px] max-w-md" : "text-[14.5px]"}`}>{f.d}</p>
              {f.big && <Link to="/user/route" className="inline-flex items-center gap-1.5 mt-6 font-semibold text-[#2c64a3] hover:underline">Find a route<ArrowRight className="size-4" /></Link>}
            </li>
          ))}
        </ul>
      </section>

      {/* ------------------------------------------------ SAMPLE DEMO */}
      <section className="max-w-[1240px] mx-auto px-5 pb-24 grid lg:grid-cols-[0.8fr_1.2fr] gap-10 items-center">
        <div>
          <p className="text-[#2c64a3] font-semibold">See a result</p>
          <h2 className="font-display text-[34px] md:text-[42px] mt-2 leading-[1.05]">The shortest route isn't always the safest one.</h2>
          <p className="text-[#34496a] mt-4 text-[17px] leading-relaxed">Tap the routes in this sample to compare them. In the real product every number comes from live routing, weather data and the model, for your departure time.</p>
        </div>
        <SampleDemo />
      </section>

      {/* ------------------------------------------------ AWS */}
      <AwsShowcase />

      {/* ------------------------------------------------ TECHNOLOGY */}
      <section id="technology" className="max-w-[1240px] mx-auto px-5 py-24">
        <p className="text-[#2c64a3] font-semibold">Technology</p>
        <h2 className="font-display text-[38px] md:text-[46px] mt-2 max-w-3xl leading-[1.05]">Open data, a transparent model and a cloud-native backend.</h2>
        <div className="mt-12 grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {TECH.map((g) => (
            <TiltCard key={g.t} max={7} glare="rgb(255 255 255 / 0.7)"
              className="rounded-[18px] bg-white/75 backdrop-blur border border-[#c9dbef] p-6 hover:border-[#397bc4]/60 overflow-hidden">
              <span className="absolute -right-10 -top-10 size-36 rounded-full border border-[#397bc4]/15 group-hover:scale-110 transition-transform duration-500" aria-hidden />
              <span className="absolute -right-4 -top-4 size-20 rounded-full border border-[#397bc4]/20 group-hover:scale-125 transition-transform duration-500" aria-hidden />
              <span className="size-11 rounded-[12px] bg-[#e3eefa] grid place-items-center group-hover:bg-[#397bc4] transition-colors">
                <g.icon className="size-5 text-[#397bc4] group-hover:text-white transition-colors" /></span>
              <h3 className="font-display text-[21px] mt-4">{g.t}</h3>
              <ul className="mt-3 space-y-2 text-[#34496a] text-[15px]">
                {g.l.map((x) => <li key={x} className="flex gap-2"><span className="mt-[9px] size-1.5 rounded-full bg-[#a7b8e8] group-hover:bg-[#397bc4] shrink-0 transition-colors" />{x}</li>)}
              </ul>
            </TiltCard>
          ))}
        </div>
      </section>

      {/* ------------------------------------------------ TRUST */}
      <section className="bg-[#f8fafd] border-y border-[#c9dbef]">
        <div className="max-w-[1240px] mx-auto px-5 py-20 grid lg:grid-cols-[1fr_1.2fr] gap-12">
          <div>
            <p className="text-[#2c64a3] font-semibold flex items-center gap-2"><ShieldCheck className="size-4" />Trust & transparency</p>
            <h2 className="font-display text-[34px] mt-2 leading-tight">Every number says where it came from.</h2>
            <p className="text-[#34496a] mt-4 leading-relaxed">Results show the provider, the retrieval time and whether a value is a forecast, a historical record or a VisibilitySim calculation. When a provider fails, you see the error; we never fill the gap with invented data.</p>
            <p className="text-[#34496a] mt-4 leading-relaxed"><strong>Limitations:</strong> weather is sampled every ~15 km, travel times come from the routing service without live traffic, and fog and visibility are estimated from weather rather than measured by roadside sensors.</p>
          </div>
          <dl className="divide-y divide-[#dde9f5] border-y border-[#dde9f5] text-[15px]">
            {[["Real data", "#17663f", "Roads and routes (OpenStreetMap, OSRM), elevation and current weather from the providers."],
              ["Forecast", "#185a80", "Open-Meteo weather for a future departure, not a roadside observation."],
              ["Historical", "#4d3a78", "The Open-Meteo archive, when you replay a past date."],
              ["Modelled", "#9a4410", "Fog, visibility, risk scores and the recommendation, calculated by VisibilitySim."],
              ["Synthetic", "#4a5763", "Practice scenarios in the simulation lab. Never mixed with real results."]].map(([k, c, v]) => (
              <div key={k} className="grid grid-cols-[120px_1fr] gap-4 py-3.5"><dt className="font-semibold" style={{ color: c }}>{k}</dt><dd className="text-[#34496a]">{v}</dd></div>
            ))}
          </dl>
        </div>
      </section>

      {/* ------------------------------------------------ ABOUT */}
      <section id="about" className="max-w-[1240px] mx-auto px-5 py-24 grid lg:grid-cols-[1.2fr_1fr] gap-12 items-center">
        <div>
          <p className="text-[#2c64a3] font-semibold">About</p>
          <h2 className="font-display text-[34px] md:text-[42px] mt-2 leading-tight">Built for AWS Winter Hacks 2026.</h2>
          <p className="text-[#34496a] mt-4 text-[17px] leading-relaxed">Fog and icy roads cause some of winter's worst travel days, especially across North India and the Himalayan foothills. VisibilitySim turns open map and weather data into a clear, explained choice between real routes, and lets operators explore how fog develops and where resources would help most.</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link to="/user/register" className="h-11 px-5 rounded-[10px] bg-[#397bc4] text-white font-semibold flex items-center btn-lift">Create a free account</Link>
            <a href={GITHUB_URL} target="_blank" rel="noreferrer" className="h-11 px-5 rounded-[10px] bg-white border border-[#a9c8e9] font-semibold flex items-center gap-2 btn-lift"><Github className="size-4" />View on GitHub</a>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4 text-center">
          {[[Mountain, "Real terrain", "3D map on AWS Terrain Tiles"], [Waves, "Fog model", "formation, spread, clearing"], [Cpu, "Two optimizers", "Greedy and MILP"], [BarChart3, "Full audit trail", "every admin action logged"]].map(([I, t, d]) => {
            const Icon = I as typeof Mountain;
            return <div key={t as string} className="rounded-[16px] bg-white/80 border border-[#c9dbef] p-5"><Icon className="size-6 mx-auto text-[#397bc4]" /><div className="font-semibold mt-2">{t as string}</div><div className="text-[13px] text-[#4b5f7d]">{d as string}</div></div>;
          })}
        </div>
      </section>

      {/* ------------------------------------------------ FOOTER */}
      <footer className="bg-forest text-ivory">
        <div className="max-w-[1240px] mx-auto px-5 py-14 grid sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr] gap-10 text-[14px]">
          <div>
            <div className="[&_*]:!text-ivory"><Logo dark /></div>
            <p className="text-ivory/70 mt-4 max-w-sm">Lowest estimated winter-related risk among the evaluated available routes. Model estimates, not guarantees.</p>
          </div>
          <div><h3 className="font-semibold mb-3">Product</h3><ul className="space-y-2 text-ivory/75">
            <li><Link to="/user/route" className="hover:text-white">Find safest route</Link></li><li><a href="#how" className="hover:text-white">How it works</a></li>
            <li><a href="#features" className="hover:text-white">Features</a></li><li><Link to="/aws" className="hover:text-white">AWS architecture</Link></li></ul></div>
          <div><h3 className="font-semibold mb-3">Resources</h3><ul className="space-y-2 text-ivory/75">
            <li><a href={`${GITHUB_URL}#readme`} target="_blank" rel="noreferrer" className="hover:text-white">Documentation</a></li>
            <li><a href={GITHUB_URL} target="_blank" rel="noreferrer" className="hover:text-white">GitHub</a></li>
            <li><Link to="/data-sources" className="hover:text-white">Data sources</Link></li>
            <li><a href={`${GITHUB_URL}/issues`} target="_blank" rel="noreferrer" className="hover:text-white">Contact & issues</a></li></ul></div>
          <div><h3 className="font-semibold mb-3">Account</h3><ul className="space-y-2 text-ivory/75">
            <li><Link to="/user/login" className="hover:text-white">Sign in</Link></li><li><Link to="/user/register" className="hover:text-white">Register</Link></li>
            <li><Link to="/admin/login" className="hover:text-white">Administrator login</Link></li>
            <li><Link to="/privacy" className="hover:text-white">Privacy</Link> · <Link to="/terms" className="hover:text-white">Terms</Link></li></ul></div>
        </div>
        <div className="border-t border-ivory/10">
          <p className="max-w-[1240px] mx-auto px-5 py-5 text-[12px] text-ivory/55">Map data © OpenStreetMap contributors (ODbL) · Routing by OSRM · Weather and elevation by Open-Meteo (CC BY 4.0) · Terrain: Terrain Tiles on AWS Open Data · Google Maps when configured. Built for WeMakeDevs AWS Winter Hacks 2026.</p>
        </div>
      </footer>
    </div>
  );
}
