/** "Built with AWS": interactive architecture, workflow, honest per-service status (from /api/public/platform). */
import { AnimatePresence, motion } from "framer-motion";
import { Activity, ArrowRight, Boxes, Database, FileCode2, HardDrive, Monitor, Network, Radio, Zap } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useAsync } from "../../hooks/useAsync";
import { api } from "../../services/api";
import { useUi } from "../../store";
import type { PlatformService } from "../../types/api";

type NodeId = "user" | "frontend" | "api_gateway" | "lambda" | "engine" | "dynamodb" | "s3" | "cloudwatch";
interface NodeInfo { id: NodeId; title: string; role: string; icon: typeof Zap; x: number; y: number; does: string; uses: string; io?: [string, string]; aws?: boolean }

const NODES: NodeInfo[] = [
  { id: "user", title: "User", role: "Browser", icon: Monitor, x: 60, y: 140, does: "Enters a start, a destination and a departure time and presses Find safest route (or checks one place).", uses: "User Portal, Admin Portal, public pages." },
  { id: "frontend", title: "Frontend", role: "React app", icon: Boxes, x: 200, y: 140, does: "Sends API requests and polls for job status, then draws the map, 3D twin and reports.", uses: "Served from the build folder (locally) or any static host. It is not part of the SAM stack." },
  { id: "api_gateway", title: "API Gateway", role: "HTTP API", icon: Network, x: 340, y: 140, aws: true, does: "API Gateway provides the entry point for frontend requests to the backend services.", uses: "Every /api/* call, for example POST /api/routes/analyze, is routed to the API Lambda.", io: ["HTTPS request", "Lambda event"] },
  { id: "lambda", title: "AWS Lambda", role: "API + worker", icon: Zap, x: 480, y: 140, aws: true, does: "Two Lambda functions. The API function validates requests, checks the login and stores a job. The worker function is invoked asynchronously and runs the simulation, so nothing waits on a long request.", uses: "Route analysis: OSRM routes + Open-Meteo weather → fog → visibility → risk → ranking. Place checks and the lab also run Greedy/MILP planning.", io: ["job id", "result + status"] },
  { id: "engine", title: "Engine", role: "Simulation · Python", icon: Activity, x: 620, y: 140, does: "The same Python engine runs locally and in the worker Lambda (container image). It is the same code in both, with no separate cloud results.", uses: "Fog model, Koschmieder visibility, risk index, hazard forecast, HiGHS MILP optimiser." },
  { id: "dynamodb", title: "DynamoDB", role: "Metadata", icon: Database, x: 760, y: 80, aws: true, does: "DynamoDB stores user, simulation, scenario, configuration and job-status information.", uses: "Items: users, simulations (status, summary), scenarios, system configuration, optimisation runs, audit log and the external-data request log.", io: ["status update", "query"] },
  { id: "s3", title: "Amazon S3", role: "Files", icon: HardDrive, x: 760, y: 200, aws: true, does: "S3 stores larger simulation outputs, exported reports and generated data files.", uses: "simulations/<id>/result.json, inputs.json (exact provider data used), optimization.json, PDF reports, provider cache.", io: ["result JSON / PDF", "download"] },
  { id: "cloudwatch", title: "CloudWatch", role: "Logs", icon: Radio, x: 480, y: 250, aws: true, does: "CloudWatch helps monitor backend execution, logs, errors and service activity.", uses: "Log groups for the API and worker functions. Structured job_started / job_completed events and errors." },
];
const EDGES: [NodeId, NodeId][] = [["user", "frontend"], ["frontend", "api_gateway"], ["api_gateway", "lambda"], ["lambda", "engine"], ["engine", "dynamodb"], ["engine", "s3"], ["lambda", "cloudwatch"]];

const STEPS = [
  "You ask for the safest route between two places.",
  "The frontend sends the request to the API.",
  "The backend validates the input and your login.",
  "A simulation job is created and stored with status QUEUED.",
  "The worker processes the job: routes, weather along them, fog, visibility, risk, ranking.",
  "Results are saved: files in S3, status and summary in DynamoDB.",
  "The frontend polls the job and fetches the result.",
  "You see the routes on the map, the recommendation, the 3D view and the report.",
];

const BENEFITS = [
  ["Serverless processing", "No server to keep running. Lambda runs the code when a request or a job arrives."],
  ["Scales with demand", "Lambda starts more copies when more requests arrive, up to the account limits. The worker is capped at 5 parallel jobs to control cost."],
  ["Persistent storage", "Results, reports and history stay in S3 and DynamoDB after the functions finish."],
  ["Central monitoring", "Logs from every function go to CloudWatch, with a 14-day retention by default."],
  ["Infrastructure as code", "One SAM template creates the whole stack: functions, API, table, bucket and log groups."],
  ["Clean API entry point", "API Gateway gives the frontend one HTTPS address for every backend call."],
];

const STATUS_STYLE: Record<string, string> = {
  IMPLEMENTED: "bg-mint text-forest", CONFIGURED: "bg-brass/25 text-brass border border-brass/60", "NOT VERIFIED": "bg-vermilion/20 text-vermilion border border-vermilion/50", PLANNED: "border border-ivory/30 text-ivory/60",
};

function Badge({ s }: { s?: PlatformService }) {
  if (!s) return null;
  return <span className={`text-[10px] font-mono tracking-wider px-1.5 py-0.5 rounded-[2px] ${STATUS_STYLE[s.status]}`}>{s.status}</span>;
}

export default function AwsShowcase({ expanded = false }: { expanded?: boolean }) {
  const p = useAsync(() => api.platform(), []);
  const reduced = useUi((s) => s.reducedMotion);
  const [sel, setSel] = useState<NodeId>("lambda");
  const svc = (id: string) => p.data?.services.find((s) => s.id === id);
  const node = NODES.find((n) => n.id === sel)!;
  const mode = p.data?.mode;
  const pos = Object.fromEntries(NODES.map((n) => [n.id, n]));

  return (
    <section id="aws" className="bg-forest text-ivory py-20 md:py-28 relative overflow-hidden">
      <div className="absolute inset-0 carto-grid-dark opacity-60 pointer-events-none" aria-hidden />
      <div className="relative max-w-6xl mx-auto px-6">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div className="max-w-3xl">
            <div className="label-caps text-snowlight">AWS integration</div>
            <h2 className="font-display text-4xl md:text-5xl mt-3 leading-[1.05]">Powered by AWS. Built for safer winter journeys.</h2>
            <p className="text-ivory/75 mt-4 text-lg">VisibilitySim combines geospatial data, scientific simulation and intelligent optimisation with scalable AWS infrastructure to analyse winter road hazards.</p>
          </div>
          <div className="border border-ivory/20 rounded-[4px] p-4 min-w-[15rem]">
            <div className="text-xs text-ivory/55">This server is running in</div>
            {(() => {
              const core = ["lambda", "api_gateway", "dynamodb", "s3"].map((id) => svc(id)?.status);
              const live = core.filter((x) => x === "IMPLEMENTED").length;
              const label = !p.data ? "Checking…" : mode === "LOCAL" ? "Local mode" : live === core.length ? "AWS connected" : "Partially configured";
              return (<>
                <div className="text-xl font-semibold mt-1 flex items-center gap-2 text-ivory">
                  <span className={`size-2.5 rounded-full ${label === "AWS connected" ? "bg-[#8fc3a5]" : label === "Local mode" ? "bg-periwinkle" : "bg-snowlight"}`} />{label}</div>
                <div className="text-[12px] text-ivory/60 mt-1 max-w-[17rem]">{mode === "LOCAL" ? "This server runs locally (SQLite + local files). The AWS services below are defined in the SAM template and are used when deployed." : mode === "AWS" ? `${live} of ${core.length} core AWS services verified by this deployment just now.` : ""}</div>
              </>);
            })()}
          </div>
        </div>

        {/* ---------------------------------------------------------------- interactive diagram */}
        <div className="mt-12 grid lg:grid-cols-[1fr_340px] gap-6">
          <div className="border border-ivory/15 rounded-[6px] bg-black/20 p-2 overflow-x-auto">
            <svg viewBox="0 30 840 260" className="min-w-[640px] w-full" role="img" aria-label="VisibilitySim AWS architecture">
              {EDGES.map(([a, b], i) => {
                const A = pos[a], B = pos[b];
                const d = `M${A.x},${A.y} C${(A.x + B.x) / 2},${A.y} ${(A.x + B.x) / 2},${B.y} ${B.x},${B.y}`;
                return (
                  <g key={i}>
                    <path d={d} stroke="#bfddf7" strokeOpacity="0.28" strokeWidth="2" fill="none" />
                    {!reduced && <circle r="3.5" fill="#c56d43"><animateMotion dur={`${2.4 + i * 0.25}s`} repeatCount="indefinite" path={d} begin={`${i * 0.3}s`} /></circle>}
                  </g>
                );
              })}
              {NODES.map((n) => {
                const Icon = n.icon;
                const active = sel === n.id;
                const s = svc(n.id === "lambda" ? "lambda" : n.id);
                return (
                  <g key={n.id} transform={`translate(${n.x - 56},${n.y - 34})`} onClick={() => setSel(n.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setSel(n.id); }}
                    tabIndex={0} role="button" aria-label={`${n.title}: show details`} aria-pressed={active} className="cursor-pointer focus:outline-none">
                    <rect width="112" height="68" rx="6" fill={active ? "#f8fafd" : "#132a42"} stroke={active ? "#c56d43" : n.aws ? "#a7b8e8" : "#397bc4"} strokeWidth={active ? 2.5 : 1.2} />
                    <foreignObject x="8" y="8" width="20" height="20"><Icon className={`size-5 ${active ? "text-forest" : "text-mint"}`} /></foreignObject>
                    <text x="34" y="22" fontSize="12" fontWeight="600" fill={active ? "#102747" : "#f8fafd"}>{n.title}</text>
                    <text x="8" y="44" fontSize="10" fill={active ? "#1a3459" : "#a9a89d"}>{n.role}</text>
                    {s && <text x="8" y="60" fontSize="8.5" fontFamily="monospace" fill={s.status === "IMPLEMENTED" ? "#4f8a69" : "#a7b8e8"}>{s.status}</text>}
                  </g>
                );
              })}
            </svg>
            <p className="text-[11px] text-ivory/45 px-3 pb-2">Click any box. The moving dots show the path of a request and of its result.</p>
          </div>
          <AnimatePresence mode="wait">
            <motion.div key={sel} initial={reduced ? false : { opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }}
              className="border border-ivory/15 rounded-[6px] p-5 bg-graphite/60">
              <div className="flex items-center justify-between gap-2"><h3 className="font-display text-2xl">{node.title}</h3><Badge s={svc(node.id)} /></div>
              <div className="text-xs text-ivory/55">{node.role}</div>
              <p className="mt-3 text-[15px]">{node.does}</p>
              <div className="mt-3 text-sm text-ivory/75"><span className="label-caps text-ivory/45 block mb-1">In VisibilitySim</span>{node.uses}</div>
              {node.io && <div className="mt-4 flex items-center gap-2 text-xs font-mono"><span className="px-2 py-1 rounded bg-black/30">{node.io[0]}</span><ArrowRight className="size-3.5 text-burnt" /><span className="px-2 py-1 rounded bg-black/30">{node.io[1]}</span></div>}
              {svc(node.id) && <p className="mt-4 text-xs text-ivory/60 border-t border-ivory/10 pt-3">Live status: {svc(node.id)!.detail}</p>}
            </motion.div>
          </AnimatePresence>
        </div>

        {/* ---------------------------------------------------------------- workflow */}
        <div className="mt-14">
          <h3 className="font-display text-2xl">What happens when you press "Find safest route"</h3>
          <ol className="mt-5 grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {STEPS.map((t, i) => (
              <motion.li key={t} initial={reduced ? false : { opacity: 0, y: 8 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.05 }}
                className="border-l-2 border-burnt/70 pl-3 py-1">
                <div className="font-mono text-xs text-burnt">{String(i + 1).padStart(2, "0")}</div>
                <div className="text-sm text-ivory/85 mt-1">{t}</div>
              </motion.li>
            ))}
          </ol>
          <p className="text-xs text-ivory/50 mt-3">{mode === "LOCAL" ? "In LOCAL MODE the same steps run on this computer: a thread pool instead of Lambda, SQLite instead of DynamoDB, local files instead of S3." : "Long simulations run asynchronously in the worker Lambda (up to 300 s), so the API answers immediately."}</p>
        </div>

        {/* ---------------------------------------------------------------- benefits + badges */}
        <div className="mt-14 grid lg:grid-cols-[1.4fr_1fr] gap-10">
          <div>
            <h3 className="font-display text-2xl">Why AWS</h3>
            <dl className="mt-5 grid sm:grid-cols-2 gap-x-8 gap-y-5">
              {BENEFITS.map(([t, d]) => <div key={t}><dt className="font-medium">{t}</dt><dd className="text-sm text-ivory/65 mt-1">{d}</dd></div>)}
            </dl>
          </div>
          <div>
            <h3 className="font-display text-2xl">Technologies</h3>
            <ul className="mt-5 space-y-2">
              {(p.data?.services ?? []).filter((s) => s.kind === "runtime").map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 border-b border-ivory/10 pb-2"><span className="font-mono text-sm">{s.name}</span><Badge s={s} /></li>
              ))}
            </ul>
            <div className="mt-5 text-xs text-ivory/55 uppercase tracking-[0.14em]">Deployment tooling</div>
            {svc("sam") && <div className="flex items-center justify-between gap-3 mt-2 border-b border-ivory/10 pb-2"><span className="font-mono text-sm flex items-center gap-2"><FileCode2 className="size-4" />AWS SAM</span><Badge s={svc("sam")} /></div>}
            <p className="text-[11px] text-ivory/50 mt-3">IMPLEMENTED = verified by this running deployment. CONFIGURED = defined in infrastructure/template.yaml, but not running for this server. Nothing is marked as working just because a setting exists.</p>
            {p.error !== null && <p className="text-xs text-vermilion mt-2">Live status could not be loaded.</p>}
          </div>
        </div>

        <div className="mt-12 flex flex-wrap items-center gap-5">
          {!expanded && <Link to="/aws" className="inline-flex items-center gap-2 h-12 px-6 rounded-[4px] bg-burnt text-white font-medium uppercase tracking-wide">Explore our AWS architecture<ArrowRight className="size-4" /></Link>}
          <p className="text-sm text-ivory/65 max-w-xl">VisibilitySim uses AWS to support the processing, storage and monitoring of winter road simulation workflows.</p>
        </div>
      </div>
    </section>
  );
}
