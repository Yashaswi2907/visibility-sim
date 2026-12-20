import { Link } from "react-router-dom";
import { useAsync } from "../../hooks/useAsync";
import { api } from "../../services/api";
import { ErrorBox, Loading } from "../../components/common/ui";

/** Public attribution, licences and data-use rules for every external source. */
export default function DataSources() {
  const d = useAsync(() => api.dataSources.metadata(), []);
  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="max-w-4xl mx-auto px-6 pt-10 flex justify-between items-center">
        <Link to="/" className="font-display text-xl">VisibilitySim</Link>
        <Link to="/user/login" className="text-sm underline">Sign in</Link>
      </header>
      <main className="max-w-4xl mx-auto px-6 py-10">
        <div className="label-caps opacity-55">Data sources</div>
        <h1 className="font-display text-4xl mt-2">Where real-world data comes from</h1>
        <p className="mt-4 opacity-80 max-w-2xl">In real-world mode, roads come from OpenStreetMap and weather from Open-Meteo. Fog, visibility, risk and interventions are VisibilitySim model outputs, and they are labelled as modelled everywhere they appear. Google Maps is only the basemap. It provides no road attributes, weather or routing to the model.</p>
        {d.loading && <Loading />}
        {d.error !== null && <ErrorBox error={d.error} retry={d.reload} />}
        <div className="grid md:grid-cols-2 gap-4 mt-8">
          {d.data?.sources.map((a) => (
            <article key={a.id} className="border border-ink/15 rounded-[3px] p-5">
              <h2 className="font-display text-xl">{a.name}</h2>
              <div className="text-sm opacity-65">{a.role}</div>
              <div className="text-sm mt-3"><span className="label-caps opacity-60">Licence</span> {a.licence}</div>
              <div className="text-sm mt-1"><a className="underline" href={a.url} target="_blank" rel="noreferrer">{a.attribution}</a></div>
              <p className="text-sm opacity-75 mt-2">{a.notes}</p>
            </article>
          ))}
        </div>
        {d.data && <p className="text-sm opacity-75 mt-6">{d.data.statement} Geocoding follows the <a className="underline" href={d.data.nominatim_policy} target="_blank" rel="noreferrer">Nominatim usage policy</a>: searches only run on submit, at most one request per second, and results are cached.</p>}
        {d.data?.labels && (
          <section className="mt-10">
            <h2 className="font-display text-2xl">How values are labelled</h2>
            <dl className="mt-3 grid gap-2 text-sm">{Object.entries(d.data.labels).map(([k, v]) => <div key={k} className="grid grid-cols-[180px_1fr] gap-3"><dt className="font-mono">{k}</dt><dd className="opacity-80">{v}</dd></div>)}</dl>
          </section>
        )}
      </main>
    </div>
  );
}
