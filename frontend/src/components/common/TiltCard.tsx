import { useRef, type CSSProperties, type ReactNode } from "react";
import { useUi } from "../../store";

/**
 * A card that tilts in 3D toward the pointer, with a soft glare that follows it.
 * Lifts on hover and keyboard focus; stays flat when reduced motion is on.
 */
export default function TiltCard({ children, className = "", max = 9, glare = "rgb(255 255 255 / 0.35)", as: Tag = "div" }: {
  children: ReactNode; className?: string; max?: number; glare?: string; as?: "div" | "li" | "article";
}) {
  const ref = useRef<HTMLElement>(null);
  const reduced = useUi((s) => s.reducedMotion);
  const set = (rx: number, ry: number, gx: number, gy: number, lift: number) => {
    const el = ref.current;
    if (!el) return;
    el.style.setProperty("--rx", `${rx}deg`); el.style.setProperty("--ry", `${ry}deg`);
    el.style.setProperty("--gx", `${gx}%`); el.style.setProperty("--gy", `${gy}%`); el.style.setProperty("--lift", `${lift}px`);
  };
  const move = (e: React.PointerEvent) => {
    if (reduced || e.pointerType === "touch") return;
    const r = ref.current!.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
    set((0.5 - py) * max * 2, (px - 0.5) * max * 2, px * 100, py * 100, -6);
  };
  const reset = () => set(0, 0, 50, 0, 0);
  const style = { "--rx": "0deg", "--ry": "0deg", "--gx": "50%", "--gy": "0%", "--lift": "0px", "--glare": glare } as CSSProperties;
  return (
    <Tag ref={ref as never} style={style} onPointerMove={move} onPointerLeave={reset}
      onFocus={() => !reduced && set(0, 0, 50, 0, -6)} onBlur={reset}
      className={`tilt-card group relative ${className}`}>
      <span className="tilt-glare" aria-hidden />
      <div className="tilt-inner relative h-full">{children}</div>
    </Tag>
  );
}
