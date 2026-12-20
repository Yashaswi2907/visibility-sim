import { RefreshCw } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { Button, ErrorBox, Loading, PageHeader, StatusPill } from "../../components/common/ui";
import { useAsync } from "../../hooks/useAsync";
import { MAPS_KEY, useMapsStatus } from "../../services/googleMaps";
import { api } from "../../services/api";
import { fmtDate } from "../../utils/risk";

const GeoMap = lazy(() => import("../../components/geo/GeoMap"));

function kb(n: number) { return n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e3).toFixed(1)} kB`; }

function MapsCheck() {
  const st = useMapsStatus();
  const [probe, setProbe] = useState(false);
  const status = !MAPS_KEY ? "NOT CONFIGURED" : st.status === "ready" && st.verifiedAt ? "HEALTHY" : st.status === "auth_failed" || st.status === "load_failed" ? "FAILED" : st.status === "loading" ? "CHECKING" : "NOT CHECKED";
  return (
    <div className="border border-ivory/15 rounded-[3px] p-4">
      <div className="flex items-center justify-between"><div className="font-mono">Google Maps JavaScript API (browser)</div><StatusPill status={status} /></div>
      <p className="text-xs text-ivory/70 mt-2">
        {!MAPS_KEY ? "VITE_GOOGLE_MAPS_API_KEY is not set in this frontend build, so no map can load. See docs/google_maps_setup.md." :
          st.verifiedAt ? `A map rendered its tiles in this browser at ${fmtDate(new Date(st.verifiedAt).toISOString())}.` :
            st.message ?? "The key is present in the build. Its value is never shown here. Run the check to load a small test map in this browser."}
      </p>
      {MAPS_KEY && !st.verifiedAt && <Button size="sm" variant="secondary" className="mt-2" onClick={() => setProbe(true)}>Run browser check</Button>}
      {probe && <div className="relative h-40 mt-3"><Suspense fallback={null}><GeoMap className="absolute inset-0" focus={{ lat: 28.6315, lon: 77.2167, zoom: 12, nonce: 1 }} /></Suspense></div>}
    </div>
  );
}

/** Google sign-in can only be truly verified when someone signs in, so show configuration + last real sign-in. */
function GoogleAuthCheck() {
  const prov = useAsync(() => api.authProviders(), []);
  const audit = useAsync(() => Promise.all(["auth.user_login", "auth.admin_login"].map((action) => api.admin.audit({ action, page_size: 100 })))
    .then((pages) => pages.flatMap((p) => p.items)).catch(() => []), []);
  const lastOk = (audit.data ?? []).filter((a) => a.result === "success" && (a.details as { method?: string } | null)?.method === "google")
    .sort((a, b) => b.ts.localeCompare(a.ts))[0];
  const enabled = prov.data?.google.enabled;
  return (
    <div className="border border-ivory/15 rounded-[8px] p-4">
      <div className="font-semibold mb-2">Google sign-in (Google Identity Services)</div>
      {prov.loading ? <Loading /> : (
        <dl className="text-sm space-y-1.5">
          <div className="flex gap-2"><dt className="opacity-65 w-40">Configuration</dt><dd>{enabled ? "Configured: OAuth client ID set on the server (validity is proven by a real sign-in)" : "Not configured: VISIM_GOOGLE_CLIENT_ID is not set"}</dd></div>
          {enabled && <div className="flex gap-2"><dt className="opacity-65 w-40">Client ID</dt><dd className="font-mono text-xs break-all">{prov.data?.google.client_id}</dd></div>}
          <div className="flex gap-2"><dt className="opacity-65 w-40">Last verified sign-in</dt><dd>{lastOk ? fmtDate(lastOk.ts) : "none yet: the token check only runs when someone signs in"}</dd></div>
        </dl>
      )}
    </div>
  );
}

export default function AdminRealWorld() {
  const [live, setLive] = useState(false);
  const ds = useAsync(() => api.admin.dataSources(live), [live]);
  const usage = useAsync(() => api.admin.geoUsage(), []);
  const u = usage.data;
  return (
    <div className="max-w-6xl space-y-8">
      <PageHeader kicker="Real-world data management" title="Data sources, cache and usage"
        sub="Statistics come from the request log the backend writes for every provider call. Live checks run only when you ask, so they do not use up provider quotas.">
        <Button size="sm" variant="secondary" busy={ds.loading && live} onClick={() => (live ? ds.reload() : setLive(true))}><RefreshCw className="size-3.5" />Run live provider checks</Button>
      </PageHeader>
      {ds.error !== null && <ErrorBox error={ds.error} retry={ds.reload} />}

      <section>
        <h2 className="font-display text-xl mb-3">Health</h2>
        <div className="grid md:grid-cols-2 gap-3">
          <div className="space-y-3"><MapsCheck /><GoogleAuthCheck /></div>
          <div className="border border-ivory/15 rounded-[8px] p-4">
            <div className="font-mono mb-2">Backend providers {ds.data?.status ? `· checked ${fmtDate(ds.data.status.checked_at)}` : "· not checked live"}</div>
            {ds.data?.status ? (
              <table className="data text-xs"><tbody>{ds.data.status.checks.map((c) => (
                <tr key={c.service}><td className="font-mono">{c.service}</td><td><StatusPill status={c.status} /></td><td className="font-mono">{c.latency_ms === null ? "—" : `${c.latency_ms} ms`}</td><td className="opacity-75">{c.detail}</td></tr>))}</tbody></table>
            ) : <p className="text-xs text-ivory/65">Press "Run live provider checks" to send one small request to each provider now.</p>}
          </div>
        </div>
      </section>

      <section>
        <h2 className="font-display text-xl mb-3">Requests by source</h2>
        {ds.loading && !ds.data ? <Loading /> : ds.data && (
          <table className="data"><thead><tr><th>Source</th><th>Requests</th><th>Live</th><th>Cache hits</th><th>OK</th><th>Failed</th><th>Avg</th><th>Last success</th><th>Last error</th></tr></thead>
            <tbody>
              {ds.data.requests.length === 0 && <tr><td colSpan={9} className="text-center opacity-60 py-4">No provider requests have been made yet.</td></tr>}
              {ds.data.requests.map((r) => (
                <tr key={r.source}><td className="font-mono">{r.source}</td><td className="font-mono">{r.requests}</td><td className="font-mono">{r.live_requests}</td><td className="font-mono">{r.cache_hits}</td>
                  <td className="font-mono">{r.succeeded}</td><td className="font-mono">{r.failed}</td><td className="font-mono text-xs">{r.avg_duration_ms === null ? "—" : `${r.avg_duration_ms} ms`}</td>
                  <td className="font-mono text-xs">{r.last_success ? fmtDate(r.last_success) : "—"}</td><td className="text-xs opacity-80 max-w-[260px] truncate" title={r.last_error ?? ""}>{r.last_error ?? "—"}</td></tr>))}
            </tbody></table>
        )}
      </section>

      {ds.data && (
        <section className="grid md:grid-cols-2 gap-6">
          <div>
            <h2 className="font-display text-xl mb-3">Cache</h2>
            <table className="data"><thead><tr><th>Kind</th><th>Entries</th><th>Size</th><th>Newest</th><th>Oldest</th></tr></thead>
              <tbody>{Object.entries(ds.data.cache).map(([k, c]) => (
                <tr key={k}><td className="font-mono">{k}</td><td className="font-mono">{c.entries}</td><td className="font-mono text-xs">{kb(c.bytes)}</td><td className="font-mono text-xs">{c.newest ? fmtDate(c.newest) : "—"}</td><td className="font-mono text-xs">{c.oldest ? fmtDate(c.oldest) : "—"}</td></tr>))}</tbody></table>
          </div>
          <div>
            <h2 className="font-display text-xl mb-3">Recent failures</h2>
            {ds.data.recent_failures.length === 0 ? <p className="text-sm text-ivory/60">None recorded.</p> : (
              <table className="data text-xs"><thead><tr><th>Time</th><th>Source</th><th>Kind</th><th>HTTP</th><th>Error</th></tr></thead>
                <tbody>{ds.data.recent_failures.map((f) => (
                  <tr key={f.id}><td className="font-mono">{fmtDate(f.ts)}</td><td className="font-mono">{f.source}</td><td className="font-mono">{f.kind}</td><td className="font-mono">{f.status_code ?? "—"}</td><td className="opacity-80">{f.error}</td></tr>))}</tbody></table>
            )}
          </div>
        </section>
      )}

      <section>
        <h2 className="font-display text-xl mb-3">Geographic usage</h2>
        {usage.error !== null && <ErrorBox error={usage.error} retry={usage.reload} />}
        {u && (
          <>
            <div className="flex flex-wrap gap-8 font-mono text-sm mb-4">
              {[["Route analyses", u.runs.route_analyses ?? 0], ["Place checks (real-world)", u.runs.real_world], ["Synthetic runs", u.runs.synthetic], ["Real completed", u.runs.real_completed], ["Real failed", u.runs.real_failed],
                ["Weather requests", u.weather_requests.requests + u.weather_requests.archive.requests], ["Road requests", u.road_requests.requests],
                ["Geocoding requests", u.geocoding_requests.requests + u.geocoding_requests.fallback.requests], ["Elevation requests", u.elevation_requests.requests]].map(([l, v]) => (
                <div key={l as string}><div className="label-caps text-ivory/50">{l}</div><div className="text-2xl">{v}</div></div>))}
            </div>
            <div className="grid md:grid-cols-2 gap-6">
              <div>
                <div className="label-caps text-ivory/55 mb-2">Regions simulated</div>
                <table className="data text-xs"><thead><tr><th>Region</th><th>Centroid</th><th>Area</th><th>Runs</th><th>Weather modes</th><th>Last run</th></tr></thead>
                  <tbody>{u.regions.length === 0 && <tr><td colSpan={6} className="text-center opacity-60 py-3">No real-world runs yet.</td></tr>}
                    {u.regions.map((r) => (
                      <tr key={r.region_id}><td>{r.label ?? r.region_id}</td><td className="font-mono">{r.centroid[0].toFixed(4)}, {r.centroid[1].toFixed(4)}</td><td className="font-mono">{r.area_km2} km²</td><td className="font-mono">{r.runs}</td>
                        <td className="font-mono">{Object.entries(r.weather_modes).map(([m, n]) => `${m} ${n}`).join(" · ")}</td><td className="font-mono">{fmtDate(r.last_run)}</td></tr>))}</tbody></table>
              </div>
              <div>
                <div className="label-caps text-ivory/55 mb-2">Data freshness (newest cache entry)</div>
                <table className="data text-xs"><tbody>{Object.entries(u.freshness).map(([k, v]) => <tr key={k}><td className="font-mono">{k}</td><td className="font-mono">{v ? fmtDate(v) : "—"}</td></tr>)}</tbody></table>
                <div className="label-caps text-ivory/55 mt-4 mb-2">Failed data-retrieval jobs</div>
                {u.failed_retrieval_jobs.length === 0 ? <p className="text-sm text-ivory/60">None.</p> : (
                  <table className="data text-xs"><tbody>{u.failed_retrieval_jobs.map((j) => <tr key={j.id}><td className="font-mono">{fmtDate(j.created_at)}</td><td>{j.scenario_name}</td><td className="opacity-80">{j.error}</td></tr>)}</tbody></table>
                )}
              </div>
            </div>
          </>
        )}
      </section>

      {ds.data && (
        <section>
          <h2 className="font-display text-xl mb-3">Attribution and terms</h2>
          <div className="grid md:grid-cols-2 gap-3">
            {ds.data.attribution.map((a) => (
              <div key={a.id} className="border border-ivory/15 rounded-[3px] p-4 text-sm">
                <div className="font-mono">{a.name}</div><div className="text-xs text-ivory/60">{a.role}</div>
                <div className="text-xs mt-2">{a.licence} · <a className="underline" href={a.url} target="_blank" rel="noreferrer">{a.attribution}</a></div>
                <div className="text-xs text-ivory/70 mt-1">{a.notes}</div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
