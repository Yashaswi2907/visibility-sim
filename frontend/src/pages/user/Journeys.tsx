import { History, Mountain, Star } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import SavedResults from "./SavedResults";
import Trips from "./Trips";

/** My Journeys: every analysis you ran (history, with reports) and the journeys you saved to re-check. */
export default function Journeys() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "saved" ? "saved" : "history";
  const set = (t: string) => setParams(t === "history" ? {} : { tab: t }, { replace: true });
  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-[34px] md:text-[40px] leading-tight">My journeys</h1>
          <p className="text-[#3e5373] mt-1">Your route comparisons, road checks and saved journeys. Open one to see the map, details and report.</p>
        </div>
        <Link to="/user/check" className="text-sm font-medium text-[#2c64a3] hover:underline flex items-center gap-1.5"><Mountain className="size-4" />Check road conditions around one place</Link>
      </header>
      <div role="tablist" aria-label="Journeys" className="flex gap-1 border-b border-[#c9dbef]">
        {([["history", "History", History], ["saved", "Saved journeys", Star]] as const).map(([k, l, Icon]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => set(k)}
            className={`relative h-11 px-4 text-[15px] font-medium flex items-center gap-2 ${tab === k ? "text-[#102747]" : "text-[#4b5f7d] hover:text-[#102747]"}`}>
            <Icon className="size-4" />{l}
            {tab === k && <span className="absolute left-2 right-2 -bottom-px h-[3px] rounded-full bg-[#397bc4]" />}
          </button>
        ))}
      </div>
      {tab === "history" ? <SavedResults embedded /> : <Trips embedded />}
    </div>
  );
}
