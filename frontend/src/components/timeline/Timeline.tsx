import { Pause, Play, RotateCcw, SkipBack, SkipForward } from "lucide-react";
import { useEffect } from "react";
import { usePlayback } from "../../store";

/** Playback over the computed time steps. The slider value is the frame shown in the 3D scene. */
export default function Timeline({ times, disabled }: { times: number[]; disabled?: boolean }) {
  const { frame, steps, playing, speed, play, pause, reset, step, setSpeed, setFrame } = usePlayback();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (disabled || tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (e.key === " ") { e.preventDefault(); (usePlayback.getState().playing ? pause : play)(); }
      if (e.key === "ArrowRight") step(1);
      if (e.key === "ArrowLeft") step(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [disabled, play, pause, step]);
  const k = Math.round(frame);
  const t = times[Math.min(k, times.length - 1)] ?? 0;
  const atStart = frame <= 0;
  const btn = "size-9 grid place-items-center rounded-[3px] border border-current/20 hover:border-current/60 disabled:opacity-40";
  return (
    <div className="flex flex-wrap items-center gap-3" aria-label="Timeline controls">
      <div className="flex items-center gap-1.5">
        <button className={btn} onClick={() => step(-1)} disabled={disabled || atStart} aria-label="Step backward"><SkipBack className="size-4" /></button>
        {playing ? (
          <button className={`${btn} bg-burnt text-forest border-burnt`} onClick={pause} disabled={disabled} aria-label="Pause"><Pause className="size-4" /></button>
        ) : (
          <button className={`${btn} bg-burnt text-forest border-burnt`} onClick={play} disabled={disabled} aria-label={atStart ? "Play" : "Resume"}><Play className="size-4" /></button>
        )}
        <button className={btn} onClick={() => step(1)} disabled={disabled || k >= steps - 1} aria-label="Step forward"><SkipForward className="size-4" /></button>
        <button className={btn} onClick={reset} disabled={disabled} aria-label="Reset to start"><RotateCcw className="size-4" /></button>
      </div>
      <input type="range" className="flex-1 min-w-40" min={0} max={Math.max(0, steps - 1)} step={1} value={k} disabled={disabled}
        onChange={(e) => { pause(); setFrame(Number(e.target.value)); }} aria-label="Simulation time" />
      <div className="font-mono text-sm w-28 text-right tabular-nums" aria-live="off">
        T+{Math.floor(t)}:{String(Math.round((t % 1) * 60)).padStart(2, "0")} <span className="opacity-50">/ {times[times.length - 1]?.toFixed(0)}h</span>
      </div>
      <div role="radiogroup" aria-label="Playback speed" className="inline-flex border border-current/20 rounded-[3px] overflow-hidden">
        {([1, 2, 4] as const).map((s) => (
          <button key={s} role="radio" aria-checked={speed === s} disabled={disabled} onClick={() => setSpeed(s)}
            className={`px-2.5 h-9 text-xs font-mono ${speed === s ? "bg-current/15" : "hover:bg-current/5"}`}>{s}×</button>
        ))}
      </div>
    </div>
  );
}
