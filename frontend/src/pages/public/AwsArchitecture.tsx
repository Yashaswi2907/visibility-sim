import { ArrowLeft } from "lucide-react";
import { Link } from "react-router-dom";
import { Logo } from "../../components/layout/Layouts";
import AwsShowcase from "../../components/public/AwsShowcase";

const RESOURCES: [string, string, string][] = [
  ["AWS::Serverless::HttpApi", "Amazon API Gateway (HTTP API)", "Routes /{proxy+} to the API function. CORS is limited to the configured frontend origin."],
  ["AWS::Serverless::Function · api", "AWS Lambda (container image, 1024 MB, 29 s)", "FastAPI through Mangum: auth, validation, job creation, results and admin APIs. It can only invoke the worker, read and write its own table and bucket, and read its log groups."],
  ["AWS::Serverless::Function · worker", "AWS Lambda (container image, 1024 MB, 300 s, max 5 in parallel)", "Runs the simulation engine and the Greedy/MILP optimiser for one job, then writes status and results."],
  ["AWS::DynamoDB::Table", "Amazon DynamoDB (single table, on-demand)", "Users, simulations and status, scenarios, configuration, optimisation runs, audit log, data-request log."],
  ["AWS::S3::Bucket", "Amazon S3 (private, encrypted, public access blocked)", "Result JSON, input snapshots, optimisation results, PDF reports and the provider cache."],
  ["AWS::Logs::LogGroup × 2", "Amazon CloudWatch Logs (14-day retention)", "API and worker logs, including structured job events."],
  ["SSM parameter", "AWS Systems Manager Parameter Store", "Holds the JWT signing secret. Nothing secret is stored in the code or the template."],
];

export default function AwsArchitecture() {
  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
        <Logo />
        <Link to="/" className="text-sm flex items-center gap-1.5 underline underline-offset-4"><ArrowLeft className="size-4" />Back to home</Link>
      </header>
      <AwsShowcase expanded />
      <section className="max-w-6xl mx-auto px-6 py-16">
        <h2 className="font-display text-3xl">What the SAM template creates</h2>
        <p className="opacity-70 mt-2 max-w-3xl">infrastructure/template.yaml (validated with cfn-lint). One <code>sam deploy</code> builds the container image and creates these resources. Whether they are running for this server is shown above.</p>
        <div className="mt-6 overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left border-b border-ink/20 text-xs uppercase tracking-wider opacity-60"><th className="py-2 pr-4">Resource</th><th className="pr-4">Service</th><th>What it does here</th></tr></thead>
            <tbody>{RESOURCES.map(([r, s, d]) => <tr key={r} className="border-b border-ink/10 align-top"><td className="py-3 pr-4 font-mono text-xs">{r}</td><td className="pr-4 font-medium">{s}</td><td className="opacity-80">{d}</td></tr>)}</tbody>
          </table>
        </div>
        <div className="grid md:grid-cols-2 gap-8 mt-12">
          <div>
            <h3 className="font-display text-2xl">Local mode and cloud mode</h3>
            <p className="mt-2 opacity-80">The same Python code runs in both. A setting (<code>VISIM_MODE</code>) chooses the storage and job runner: SQLite, local files and a thread pool locally, or DynamoDB, S3 and the worker Lambda on AWS. The interface always shows which mode is active and never shows a local process as a cloud service.</p>
          </div>
          <div>
            <h3 className="font-display text-2xl">What is not on AWS</h3>
            <p className="mt-2 opacity-80">The React frontend is not part of the SAM stack. Serve <code>frontend/dist</code> from any static host or locally, with <code>VITE_API_BASE</code> pointing at the API URL. Road data comes from OpenStreetMap, weather from Open-Meteo and the basemap from Google Maps. These are external services that the Lambda functions or the browser call directly.</p>
          </div>
        </div>
        <p className="text-sm opacity-65 mt-10">Deployment steps, costs and the verification script: <code>docs/AWS_deployment.md</code> and <code>docs/aws_architecture.md</code>.</p>
      </section>
    </div>
  );
}
