import { ArrowRight, Cloud, Cpu, Database, Layers, Network, Radar, Route, ShieldCheck, Sigma, Sparkles, Waves } from "lucide-react";
import { lazy, Suspense } from "react";
import { Link } from "react-router-dom";
import AwsShowcase from "../../components/public/AwsShowcase";
import { Logo } from "../../components/layout/Layouts";

const WinterScene = lazy(() => import("../../components/route/WinterScene"));


const STEPS = [
  { n: "01", t: "Find the real routes", d: "Your start and destination go to an OpenStreetMap routing service (OSRM), which returns the available route alternatives. We never invent extra routes." },
  { n: "02", t: "Read the weather where you'll be", d: "Each route is split into ~5 km sections. Open-Meteo forecasts (or past records) are taken along the way, for the time you would reach each section." },
  { n: "03", t: "Model fog, visibility and risk", d: "The same fog engine used across VisibilitySim estimates fog formation, Koschmieder visibility and a 0–100 road risk for every section." },
  { n: "04", t: "Compare and explain", d: "Routes are scored on average risk, high-risk distance and the worst section. The lowest-risk evaluated route is recommended, with the reasons." },
];

const CAPS = [
  { icon: Network, t: "Graph fog propagation", d: "Diffusion, upwind wind advection, formation and dissipation on the road-segment graph." },
  { icon: Radar, t: "Hazard forecasting", d: "Peak risk, time to peak, time until high risk and hours above threshold per segment." },
  { icon: Sparkles, t: "Resource optimisation", d: "Budget, capacity, compatibility and minimum-duration constraints solved exactly with HiGHS." },
  { icon: Layers, t: "Interactive 3D", d: "Every road, fog particle and marker is driven by the numerical output, step by step." },
  { icon: ShieldCheck, t: "Separate operator roles", d: "A user workspace and an isolated administrator console, enforced on the server." },
  { icon: Cloud, t: "Runs anywhere", d: "Fully offline in local mode, or on AWS Lambda with DynamoDB, S3 and CloudWatch." },
];

export default function Landing() {
  return (
    <div className="bg-paper text-ink">
      <header className="absolute top-0 inset-x-0 z-20">
        <div className="max-w-[1400px] mx-auto px-6 h-16 flex items-center justify-between">
          <Logo />
          <nav className="flex items-center gap-5 text-sm">
            <a href="#how" className="hidden md:inline opacity-70 hover:opacity-100">How it works</a>
            <a href="#science" className="hidden md:inline opacity-70 hover:opacity-100">Science</a>
            <a href="#architecture" className="hidden md:inline opacity-70 hover:opacity-100">Architecture</a>
            <a href="#aws" className="hidden md:inline opacity-70 hover:opacity-100">Built with AWS</a>
            <Link to="/user/login" className="font-medium">User Login</Link>
            <Link to="/admin/login" className="font-mono text-xs border border-ink/25 px-2.5 py-1.5 rounded-[3px] hover:border-ink">Admin Login</Link>
          </nav>
        </div>
      </header>

      {/* HERO */}
      <section className="relative bg-night text-white overflow-hidden min-h-[92vh] flex items-center">
        <Suspense fallback={null}><WinterScene className="absolute inset-0" /></Suspense>
        <div className="absolute inset-0 bg-gradient-to-r from-[#0b1b2e] via-[#0b1b2e]/75 to-transparent" />
        <div className="relative max-w-[1400px] w-full mx-auto px-6 pt-28 pb-16">
          <div className="label-caps text-mint">Winter route planning · fog, visibility &amp; road risk</div>
          <h1 className="font-display text-[44px] sm:text-6xl xl:text-[78px] leading-[0.98] mt-5 tracking-tight max-w-3xl">
            Winter roads.<br />Smarter routes.<br /><span className="text-[#5fe0d4]">Better-informed journeys.</span>
          </h1>
          <p className="mt-6 text-lg leading-relaxed max-w-xl text-white/80">
            Enter where you are going. VisibilitySim compares the real route options, checks the weather along each one
            for the time you will be there, and recommends the one with the lowest estimated winter risk.
          </p>
          <div className="mt-9 flex flex-wrap gap-3">
            <Link to="/user/route" className="inline-flex items-center gap-2 h-12 px-6 bg-dawn text-white font-semibold rounded-full shadow-lg hover:brightness-110">FIND YOUR SAFEST ROUTE <ArrowRight className="size-4" /></Link>
            <a href="#how" className="inline-flex items-center h-12 px-6 rounded-full border border-white/40 hover:bg-white/10 font-semibold">EXPLORE HOW IT WORKS</a>
          </div>
          <div className="mt-6 flex flex-wrap gap-4 text-sm text-white/70">
            <Link to="/user/login" className="hover:text-white underline-offset-4 hover:underline">User login</Link>
            <Link to="/admin/login" className="hover:text-white underline-offset-4 hover:underline">Admin login</Link>
            <a href="#aws" className="hover:text-white underline-offset-4 hover:underline">Built with AWS</a>
          </div>
          <p className="mt-10 font-mono text-[11px] text-white/45 max-w-lg">Routes from OSRM (OpenStreetMap data), weather from Open-Meteo. Fog, visibility and risk are modelled estimates, not roadside sensor readings, and no route is guaranteed safe.</p>
        </div>
      </section>

      <section id="how" className="bg-forest text-ivory">
        <div className="max-w-[1400px] mx-auto px-6 py-24 grid lg:grid-cols-[0.6fr_1.4fr] gap-14">
          <div>
            <div className="label-caps text-mint/80">How it works</div>
            <h2 className="font-display text-4xl mt-3 leading-tight">Two places in. One explained recommendation out.</h2>
            <p className="text-ivory/65 mt-4 text-[15px] leading-relaxed">You choose where and when. Everything else is retrieved or computed, and every number is labelled with where it came from.</p>
          </div>
          <ol className="grid sm:grid-cols-2 gap-x-10 gap-y-12">
            {STEPS.map((s) => (
              <li key={s.n} className="border-t border-ivory/20 pt-5">
                <div className="font-display text-brass text-lg">{s.n}</div>
                <div className="font-display text-2xl mt-2">{s.t}</div>
                <p className="text-ivory/65 mt-2 text-sm leading-relaxed">{s.d}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* EXAMPLE RESULT + DATA TRANSPARENCY */}
      <section id="example" className="max-w-[1400px] mx-auto px-6 py-24 grid lg:grid-cols-[1fr_1.1fr] gap-14 items-start">
        <div>
          <div className="label-caps text-[#b8430a]">What you get</div>
          <h2 className="font-display text-4xl mt-3 leading-tight max-w-lg">A recommendation you can check, not a black box.</h2>
          <p className="text-[15.5px] text-[#4a5d6c] mt-4 max-w-lg leading-relaxed">Every route the routing service returned is shown on the map with its distance, travel time,
            estimated risk, high- and critical-risk distance and lowest estimated visibility. Tap any section to see the weather and the main reason for its risk.</p>
          <dl className="mt-8 divide-y divide-[#d9e2e8] border-y border-[#d9e2e8] text-[15px]">
            {[["Real data", "Roads and routes (OpenStreetMap, OSRM), elevation, current weather"], ["Forecast", "Open-Meteo weather for future departures"],
              ["Historical", "Open-Meteo archive when you replay a past date"], ["Modelled", "Fog, visibility, risk scores and the recommendation"],
              ["Synthetic", "Practice scenarios in the simulation lab, never mixed with real results"]].map(([k, v]) => (
              <div key={k} className="grid grid-cols-[120px_1fr] gap-4 py-3"><dt className="font-semibold">{k}</dt><dd className="text-[#4a5d6c]">{v}</dd></div>
            ))}
          </dl>
        </div>
        <figure className="rounded-[18px] bg-white border border-[#d9e2e8] p-5 md:p-7">
          <figcaption className="flex items-center justify-between text-[13px] text-[#5b6b7a] mb-4">
            <span className="font-semibold text-[#172b3a]">Example layout</span><span>Illustrative values, not live conditions</span></figcaption>
          <div className="grid sm:grid-cols-2 gap-3">
            {[{ n: "Route A", tag: "Recommended", lvl: "#2fbf71", txt: "Low estimated winter risk", d: "386 km", t: "4 h 56 min", h: "None", v: "1.8 km" },
              { n: "Route B", tag: "#2", lvl: "#f07a2a", txt: "High estimated winter risk", d: "401 km", t: "5 h 23 min", h: "38 km", v: "120 m" }].map((r, i) => (
              <div key={r.n} className={`rounded-[12px] p-4 border-2 ${i === 0 ? "border-[#12c8b8]" : "border-[#e6ecf0]"}`}>
                <div className="flex items-center gap-2"><span className="font-display text-lg">{r.n}</span>
                  <span className={`text-[11px] font-bold rounded-full px-2 py-0.5 ${i === 0 ? "bg-[#12c8b8] text-[#0b1b2e]" : "text-[#5b6b7a]"}`}>{r.tag}</span></div>
                <div className="text-sm font-semibold mt-1.5" style={{ color: i === 0 ? "#1d8f55" : r.lvl }}>{r.txt}</div>
                <dl className="grid grid-cols-2 gap-y-1 gap-x-2 mt-2 text-[13px]">
                  <dt className="text-[#5b6b7a]">Distance</dt><dd className="font-medium">{r.d}</dd><dt className="text-[#5b6b7a]">Time</dt><dd className="font-medium">{r.t}</dd>
                  <dt className="text-[#5b6b7a]">High-risk</dt><dd className="font-medium">{r.h}</dd><dt className="text-[#5b6b7a]">Lowest vis.</dt><dd className="font-medium">{r.v}</dd>
                </dl>
              </div>
            ))}
          </div>
          <p className="mt-4 text-[14.5px] bg-[#eef8f9] rounded-[10px] p-3.5"><strong>Why Route A?</strong> Compared with Route B it has 38 km less high-risk road and a less severe worst section. It is also 27 minutes faster.</p>
          <p className="mt-3 text-[12.5px] text-[#5b6b7a]">VisibilitySim never calls a route safe. It recommends the lowest estimated winter-related risk among the evaluated available routes.</p>
        </figure>
      </section>

      {/* CAPABILITIES */}
      <section id="capabilities" className="max-w-[1400px] mx-auto px-6 py-24">
        <div className="flex flex-wrap items-end justify-between gap-6 mb-12">
          <h2 className="font-display text-4xl max-w-xl leading-tight">Built like an instrument, not a dashboard.</h2>
          <Link to="/user/register" className="inline-flex items-center gap-2 text-sm underline underline-offset-4 decoration-burnt">Create a free account <ArrowRight className="size-4" /></Link>
        </div>
        <div className="grid md:grid-cols-3 border-t border-l border-ink/15">
          {CAPS.map(({ icon: Icon, t, d }) => (
            <div key={t} className="border-r border-b border-ink/15 p-7">
              <Icon className="size-5 text-oxblood" />
              <div className="font-display text-xl mt-4">{t}</div>
              <p className="text-sm opacity-70 mt-2 leading-relaxed">{d}</p>
            </div>
          ))}
        </div>
      </section>

      {/* SCIENCE */}
      <section id="science" className="bg-ivory border-y border-ink/10">
        <div className="max-w-[1400px] mx-auto px-6 py-24 grid lg:grid-cols-2 gap-16">
          <div>
            <div className="label-caps text-sage flex items-center gap-2"><Waves className="size-3.5" />Scientific simulation</div>
            <h2 className="font-display text-4xl mt-3 leading-tight">A transparent reduced-order fog model.</h2>
            <dl className="mt-8 space-y-6 text-sm">
              {[
                ["Formation driver", "Sᵢ = max(0, RHᵢ − RH₀)/(100 − RH₀) · exp(−|Tᵢ − Tdᵢ| / τ)"],
                ["Propagation", "dFᵢ/dt = D Σ wᵢⱼ(Fⱼ − Fᵢ) − advection + a Sᵢ(1 − Fᵢ) − λFᵢ"],
                ["Visibility (Koschmieder)", "V = 3.912 / (β_clear + k_f · F)"],
                ["Risk score", "100 · (0.65 H_vis + 0.20 H_road + 0.15 H_geom)"],
              ].map(([k, v]) => (
                <div key={k} className="grid grid-cols-[150px_1fr] gap-4 border-b border-ink/10 pb-4">
                  <dt className="label-caps opacity-60 pt-1">{k}</dt>
                  <dd className="font-mono text-[13px]">{v}</dd>
                </div>
              ))}
            </dl>
            <p className="text-xs opacity-60 mt-6">Dew point via the Magnus approximation; weather via spatially correlated AR(1) processes. Risk is a severity index, not an accident probability.</p>
          </div>
          <div id="optimization">
            <div className="label-caps text-burnt flex items-center gap-2"><Sigma className="size-3.5" />Optimisation</div>
            <h2 className="font-display text-4xl mt-3 leading-tight">Three strategies, one budget.</h2>
            <div className="mt-8 space-y-5">
              {[
                ["No intervention", "The baseline: modelled exposure = Σ length × risk × time."],
                ["Greedy", "Ranks deployment blocks by exposure removed per resource unit. Fast, deterministic, no optimality guarantee."],
                ["MILP", "Binary decisions per segment, hour and intervention with budget, capacity, compatibility, conflict, minimum-duration and switching constraints, solved by HiGHS via scipy.optimize.milp. Solver status is reported as-is."],
              ].map(([k, v], i) => (
                <div key={k} className="flex gap-5">
                  <div className="font-mono text-sm text-burnt w-6">{i + 1}</div>
                  <div><div className="font-display text-xl">{k}</div><p className="text-sm opacity-70 mt-1 leading-relaxed">{v}</p></div>
                </div>
              ))}
            </div>
            <p className="text-xs opacity-60 mt-6">Recommendations exist inside the simulation only; the software never deploys signs, dispatches patrols or controls vehicles.</p>
          </div>
        </div>
      </section>

      {/* ARCHITECTURE */}
      <section id="architecture" className="max-w-[1400px] mx-auto px-6 py-24">
        <div className="label-caps opacity-55">Technology architecture</div>
        <h2 className="font-display text-4xl mt-3 max-w-2xl leading-tight">One engine, two execution environments.</h2>
        <div className="mt-12 grid lg:grid-cols-[1fr_auto_1fr_auto_1fr] items-stretch gap-4 font-mono text-[12.5px]">
          {[
            { icon: Route, t: "React + Three.js", l: ["React 19 · TypeScript · Vite", "React Three Fiber + Drei", "Recharts · Zustand · Router"] },
            null,
            { icon: Cpu, t: "FastAPI backend", l: ["JWT cookies · Argon2id", "Server-side RBAC", "NumPy · SciPy · NetworkX"] },
            null,
            { icon: Database, t: "Storage", l: ["Local: SQLite + files", "AWS: DynamoDB + S3", "Same interfaces"] },
          ].map((b, i) => b ? (
            <div key={i} className="border border-ink/20 rounded-[3px] p-5 bg-paper">
              <b.icon className="size-5 text-sage" />
              <div className="font-display text-lg mt-3 font-sans">{b.t}</div>
              <ul className="mt-3 space-y-1 opacity-75">{b.l.map((x) => <li key={x}>{x}</li>)}</ul>
            </div>
          ) : <div key={i} className="hidden lg:grid place-items-center opacity-40"><ArrowRight className="size-5" /></div>)}
        </div>
</section>

      <AwsShowcase />

      <footer className="border-t border-ink/15">
        <div className="max-w-[1400px] mx-auto px-6 py-10 flex flex-wrap items-center justify-between gap-6 text-sm">
          <Logo />
          <div className="flex gap-5 opacity-70">
            <Link to="/user/login">User Login</Link><Link to="/user/register">Register</Link><Link to="/admin/login">Admin Login</Link><Link to="/data-sources">Data sources</Link><Link to="/aws">AWS architecture</Link>
          </div>
          <div className="font-mono text-[11px] opacity-55">Built for WeMakeDevs AWS Winter Hacks 2026 · modelled estimates only</div>
        </div>
      </footer>
    </div>
  );
}
