import { Box, Map as MapIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { ErrorBox, Loading } from "../../components/common/ui";
import Timeline from "../../components/timeline/Timeline";
import { NoChecksYet, ResultPicker, useChosenCheck } from "../../components/user/ResultPicker";
import { LEVEL_META, RoadInfo } from "../../components/user/simple";
import { useSearchParams } from "react-router-dom";
import { useAsync, useResults } from "../../hooks/useAsync";
import { api } from "../../services/api";
import { usePlayback } from "../../store";

const GeoMap = lazy(() => import("../../components/geo/GeoMap"));
const RoadScene = lazy(() => import("../../components/scene3d/RoadScene"));

export default function ExploreMap() {
  const pick = useChosenCheck();
  const res = useResults(pick.simId);
  const sum = useAsync(() => (pick.simId ? api.checks.summary(pick.simId) : Promise.resolve(null)), [pick.simId]);
  const result = res.data?.result ?? null;
  const real = result?.mode === "real";
  const [view, setView] = useState<"map" | "3d">("map");
  const setSteps = usePlayback((s) => s.setSteps);
  const select = usePlayback((s) => s.select);
  const selected = usePlayback((s) => s.selected);
  const [params] = useSearchParams();
  const road = params.get("road");
  useEffect(() => {
    if (!result) return;
    setSteps(result.times_h.length);
    select(road && result.network.segments.some((x) => x.segment_id === road) ? road : null, !!road);
    if (result.mode !== "real") setView("3d");
  }, [result, setSteps, select, road]);
  const opt = useMemo(() => {
    const runs = res.data?.optimization.runs;
    return runs?.milp?.assignments ? runs.milp : runs?.greedy?.assignments ? runs.greedy : null;
  }, [res.data]);

  if (!pick.simId) return <NoChecksYet loading={pick.loading} />;
  return (
    <div className="-mx-5 md:-mx-8 -my-7 flex flex-col lg:h-[calc(100vh-4rem)]">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 md:px-8 py-3 border-b border-ink/10 bg-paper">
        <div>
          <h1 className="font-display text-2xl">Explore map</h1>
          <p className="text-xs opacity-60">Click a road to see its details. Use the layers button on the map to switch what is shown.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <ResultPicker {...pick} />
          <div className="flex border border-ink/20 rounded-[4px] overflow-hidden" role="tablist">
            {real && <button role="tab" aria-selected={view === "map"} onClick={() => setView("map")} className={`h-10 px-3 flex items-center gap-1.5 ${view === "map" ? "bg-forest text-ivory" : "bg-white"}`}><MapIcon className="size-4" />Map</button>}
            <button role="tab" aria-selected={view === "3d"} onClick={() => setView("3d")} className={`h-10 px-3 flex items-center gap-1.5 ${view === "3d" ? "bg-forest text-ivory" : "bg-white"}`}><Box className="size-4" />Explore in 3D</button>
          </div>
        </div>
      </div>
      {res.error ? <div className="p-6"><ErrorBox error={res.error} /></div> : !result ? <Loading /> : (
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
          <div className="relative flex-1 min-h-[460px] bg-forest">
            <Suspense fallback={<Loading />}>
              {view === "map" && real
                ? <GeoMap simple className="absolute inset-0 h-full w-full" result={result} optimization={opt} regionRing={result.geo?.region.ring} />
                : <div className="absolute inset-0"><RoadScene result={result} optimization={opt} className="h-full w-full" /></div>}
            </Suspense>
            <div className="absolute bottom-3 left-3 right-3 sm:right-auto bg-forest/90 text-ivory rounded-[4px] p-3 text-xs pointer-events-none max-w-sm">
              <div className="flex flex-wrap gap-3 mb-1.5">{(["low", "moderate", "high", "critical"] as const).map((l) => <span key={l} className="flex items-center gap-1.5"><span className="inline-block w-4 h-1.5 rounded" style={{ background: LEVEL_META[l].color }} />{LEVEL_META[l].label}</span>)}</div>
              <p className="text-ivory/70">{view === "3d" ? "Fog animation shows the model's estimated fog over the selected roads." : "Colours show the model's estimated road safety at the time on the slider below."}</p>
            </div>
          </div>
          <aside className={`lg:w-[360px] shrink-0 border-l border-ink/10 bg-paper overflow-y-auto ${selected ? "" : "hidden lg:block"}`}>
            <RoadInfo result={result} summary={sum.data} onClose={() => select(null, false)} />
          </aside>
        </div>
      )}
      {result && <div className="px-5 md:px-8 py-3 border-t border-ink/10 bg-forest text-ivory"><Timeline times={result.times_h} /></div>}
    </div>
  );
}
