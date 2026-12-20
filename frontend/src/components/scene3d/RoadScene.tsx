import { CameraControls, Html, Line } from "@react-three/drei";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Camera, Expand, Gauge, LocateFixed, Minimize, RotateCcw, Square } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import * as THREE from "three";
import { usePlayback, useUi } from "../../store";
import type { OptReport, SimulationResult } from "../../types/api";
import { activeInterventions, categorize, fmtVis, INTERVENTION_COLORS, INTERVENTION_SHORT, RISK_COLORS } from "../../utils/risk";
import { buildFrame, resample, ribbon, rng, SCALE, sampleAngle, sampleAt, sampleScalar, type SceneFrame } from "./geometry";

const MAX_SEG = 48;
const ROAD_W = 0.55;

interface Props {
  result: SimulationResult;
  optimization?: OptReport | null;
  variant?: "workspace" | "landing" | "compact";
  className?: string;
  showFog?: boolean;
}

interface SegGeo {
  id: string;
  index: number;
  pts: THREE.Vector3[];
  mid: THREE.Vector3;
  road: THREE.BufferGeometry;
  haze: THREE.BufferGeometry;
  hit: THREE.BufferGeometry;
  halo: THREE.BufferGeometry;
  center: THREE.Vector3[];
}

function roadWidth(result: SimulationResult, frame: SceneFrame) {
  // synthetic scenes keep their original look; real networks scale with the region (min ~8 m, max 55 m)
  if (result.mode !== "real") return ROAD_W;
  // long routes are drawn at a reduced scale: keep the road clearly visible across the whole scene
  if (frame.scale < SCALE) return Math.min(0.9, Math.max(0.5, frame.extent * 0.014));
  return Math.min(0.55, Math.max(0.08, (frame.extent - 6) * 0.018));
}

function useSceneData(result: SimulationResult) {
  return useMemo(() => {
    const frame = buildFrame(result);
    const W = roadWidth(result, frame);
    const spacing = Math.max(0.05, Math.min(0.25, W * 0.6));
    const segs: SegGeo[] = result.network.segments.map((s, index) => {
      const raw = s.polyline.map((p) => frame.toScene(p[0], p[1], p[2]));
      const pts = resample(raw, spacing);
      const lifted = pts.map((p) => new THREE.Vector3(p.x, frame.height(p.x, p.z) + 0.035, p.z));
      const mid = lifted[Math.floor(lifted.length / 2)].clone();
      return {
        id: s.segment_id, index, pts: lifted, mid,
        road: ribbon(pts, W, frame, 0.02),
        haze: ribbon(pts, W * 4.4, frame, 0.06),
        hit: ribbon(pts, Math.max(W * 2.5, 0.3), frame, 0.03),
        halo: ribbon(pts, W * 2.1, frame, 0.012),
        center: lifted.map((p) => p.clone().setY(p.y + 0.004)),
      };
    });
    return { frame, segs, W };
  }, [result]);
}

// ------------------------------------------------------------------ terrain & decoration

const Terrain = memo(function Terrain({ frame, low }: { frame: SceneFrame; low: boolean }) {
  const geo = useMemo(() => {
    const n = low ? 48 : 96;
    const size = frame.extent * 2;
    const g = new THREE.PlaneGeometry(size, size, n, n);
    g.rotateX(-Math.PI / 2);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const col = new Float32Array(pos.count * 3);
    const snow = new THREE.Color("#e9ece6"), rock = new THREE.Color("#9fb0a6"), low_ = new THREE.Color("#c9d2cc");
    let hmin = Infinity, hmax = -Infinity;
    const hs = new Float32Array(pos.count);
    const r = rng(7);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const h = frame.height(x, z) - 0.03 + (r() - 0.5) * 0.05;
      hs[i] = h;
      hmin = Math.min(hmin, h); hmax = Math.max(hmax, h);
    }
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, hs[i]);
      const t = hmax > hmin ? (hs[i] - hmin) / (hmax - hmin) : 0;
      c.copy(low_).lerp(t > 0.55 ? snow : rock, Math.abs(t - 0.55) * 1.6);
      col.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.computeVertexNormals();
    return g;
  }, [frame, low]);
  useEffect(() => () => geo.dispose(), [geo]);
  return (
    <mesh geometry={geo} receiveShadow>
      <meshStandardMaterial vertexColors flatShading roughness={0.95} metalness={0} />
    </mesh>
  );
});

const Trees = memo(function Trees({ frame, segs, low }: { frame: SceneFrame; segs: SegGeo[]; low: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const placements = useMemo(() => {
    const r = rng(segs.length * 131 + 17);
    const out: { x: number; z: number; h: number; s: number }[] = [];
    const target = low ? 70 : 220;
    const flat = segs.flatMap((s) => s.pts.filter((_, i) => i % 3 === 0));
    let guard = 0;
    while (out.length < target && guard++ < target * 30) {
      const x = (r() * 2 - 1) * (frame.extent - 1.5), z = (r() * 2 - 1) * (frame.extent - 1.5);
      let dmin = Infinity;
      for (const p of flat) { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < dmin) dmin = d; }
      if (dmin < 1.1 ** 2 || dmin > 9 ** 2) continue;
      out.push({ x, z, h: frame.height(x, z), s: 0.55 + r() * 0.6 });
    }
    return out;
  }, [frame, segs, low]);
  useEffect(() => {
    const m = ref.current;
    if (!m) return;
    const o = new THREE.Object3D();
    placements.forEach((p, i) => {
      o.position.set(p.x, p.h + 0.45 * p.s, p.z);
      o.scale.setScalar(p.s);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
  }, [placements]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, placements.length]} castShadow>
      <coneGeometry args={[0.28, 0.95, low ? 5 : 7]} />
      <meshStandardMaterial color="#3d5248" flatShading roughness={1} />
    </instancedMesh>
  );
});

const Signs = memo(function Signs({ segs }: { segs: SegGeo[] }) {
  // a roadside sign near the start of every highway/arterial-length segment
  return (
    <group>
      {segs.filter((_, i) => i % 2 === 0).map((s) => {
        const p = s.pts[Math.min(4, s.pts.length - 1)], q = s.pts[Math.min(6, s.pts.length - 1)];
        const dir = new THREE.Vector3().subVectors(q, p).setY(0).normalize();
        const off = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(0.55);
        const pos = p.clone().add(off);
        return (
          <group key={s.id} position={pos}>
            <mesh position={[0, 0.22, 0]}><cylinderGeometry args={[0.015, 0.015, 0.44, 5]} /><meshStandardMaterial color="#5b625e" /></mesh>
            <mesh position={[0, 0.48, 0]} rotation={[0, Math.atan2(dir.x, dir.z), 0]}><boxGeometry args={[0.22, 0.14, 0.015]} /><meshStandardMaterial color="#f8fafd" /></mesh>
          </group>
        );
      })}
    </group>
  );
});

// ------------------------------------------------------------------ dynamic layers

function Roads({ segs, result, interactive }: { segs: SegGeo[]; result: SimulationResult; interactive: boolean }) {
  const mats = useRef<(THREE.MeshStandardMaterial | null)[]>([]);
  const halos = useRef<(THREE.Mesh | null)[]>([]);
  const select = usePlayback((s) => s.select);
  const [hover, setHover] = useState<string | null>(null);
  useEffect(() => { document.body.style.cursor = hover && interactive ? "pointer" : ""; return () => { document.body.style.cursor = ""; }; }, [hover, interactive]);
  const tmp = useMemo(() => new THREE.Color(), []);
  useFrame(() => {
    const { frame, selected } = usePlayback.getState();
    segs.forEach((s, i) => {
      const m = mats.current[i];
      if (m) {
        const r = sampleAt(result.series.risk, frame, i);
        m.color.copy(tmp.set(RISK_COLORS[categorize(r, result.thresholds)]));
        m.emissive.copy(m.color).multiplyScalar(s.id === hover ? 0.35 : 0.12);
      }
      const h = halos.current[i];
      if (h) h.visible = selected === s.id;
    });
  });
  return (
    <group>
      {segs.map((s, i) => (
        <group key={s.id}>
          <mesh geometry={s.halo} ref={(el) => { halos.current[i] = el; }} visible={false}>
            <meshBasicMaterial color="#f8fafd" />
          </mesh>
          <mesh geometry={s.road} receiveShadow>
            <meshStandardMaterial ref={(el) => { mats.current[i] = el; }} roughness={0.7} />
          </mesh>
          <Line points={s.center} color="#f7f5ef" lineWidth={1} dashed dashSize={0.12} gapSize={0.12} transparent opacity={0.75} />
          {interactive && (
            <mesh geometry={s.hit}
              onPointerOver={(e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); setHover(s.id); }}
              onPointerOut={() => setHover((h) => (h === s.id ? null : h))}
              onClick={(e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); select(s.id); }}>
              <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
            </mesh>
          )}
        </group>
      ))}
    </group>
  );
}

function Junctions({ result, frame, w }: { result: SimulationResult; frame: SceneFrame; w: number }) {
  // mark real intersections only: pass-through points (e.g. the ~5 km section breaks along a route) are not junctions
  const degree = useMemo(() => {
    const d = new Map<number, number>();
    for (const sg of result.network.segments) {
      d.set(sg.from_node, (d.get(sg.from_node) ?? 0) + 1);
      d.set(sg.to_node, (d.get(sg.to_node) ?? 0) + 1);
    }
    return d;
  }, [result]);
  return (
    <group>
      {result.network.nodes.filter((n) => (degree.get(n.id) ?? 0) !== 2).map((n) => {
        const v = frame.toScene(n.x, n.y, n.z);
        return (
          <mesh key={n.id} position={[v.x, frame.height(v.x, v.z) + 0.03, v.z]}>
            <cylinderGeometry args={[w * 0.62, w * 0.62, 0.03, 12]} />
            <meshStandardMaterial color="#3a423e" roughness={0.8} />
          </mesh>
        );
      })}
    </group>
  );
}

const fogVert = /* glsl */ `
  uniform float uFog[${MAX_SEG}];
  uniform float uTime;
  uniform vec2 uWind;
  uniform float uWindSpeed;
  uniform float uSize;
  attribute float aSeg;
  attribute vec3 aRand;
  varying float vAlpha;
  void main() {
    float f = uFog[int(aSeg)];
    float travel = fract(aRand.x + uTime * (0.03 + uWindSpeed * 0.025)) - 0.5;
    vec3 p = position;
    p.xz += uWind * travel * 1.6;
    p.y += aRand.y * (0.25 + 1.1 * f) + sin(uTime * 0.6 + aRand.z * 6.28) * 0.04;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = uSize * (0.6 + 1.2 * f) * (0.7 + aRand.z * 0.6) / -mv.z;
    float edge = 1.0 - smoothstep(0.35, 0.5, abs(travel));
    vAlpha = min(1.0, f * 1.6) * edge * (0.45 + 0.45 * aRand.z);
  }
`;
const fogFrag = /* glsl */ `
  varying float vAlpha;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c);
    if (d > 0.5) discard;
    float a = smoothstep(0.5, 0.0, d);
    gl_FragColor = vec4(0.93, 0.94, 0.92, a * vAlpha);
  }
`;

function Fog({ segs, result, low, spread }: { segs: SegGeo[]; result: SimulationResult; low: boolean; spread: number }) {
  const { geo, uniforms } = useMemo(() => {
    const per = low ? 28 : 72;
    const r = rng(99);
    const pos: number[] = [], seg: number[] = [], rnd: number[] = [];
    segs.forEach((s) => {
      for (let k = 0; k < per; k++) {
        const p = s.pts[Math.floor(r() * s.pts.length)];
        pos.push(p.x + (r() - 0.5) * spread, p.y + 0.05, p.z + (r() - 0.5) * spread);
        seg.push(Math.min(s.index, MAX_SEG - 1));
        rnd.push(r(), r(), r());
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("aSeg", new THREE.Float32BufferAttribute(seg, 1));
    g.setAttribute("aRand", new THREE.Float32BufferAttribute(rnd, 3));
    return {
      geo: g,
      uniforms: {
        uFog: { value: new Array(MAX_SEG).fill(0) }, uTime: { value: 0 }, uWind: { value: new THREE.Vector2(1, 0) },
        uWindSpeed: { value: 2 }, uSize: { value: low ? 220 : 300 },
      },
    };
  }, [segs, low, spread]);
  useEffect(() => () => geo.dispose(), [geo]);
  const hazeMats = useRef<(THREE.MeshBasicMaterial | null)[]>([]);
  const reduced = useUi((s) => s.reducedMotion);
  useFrame((_, dt) => {
    const { frame } = usePlayback.getState();
    const arr = uniforms.uFog.value as number[];
    let ws = 0;
    segs.forEach((_s, i) => {
      const f = sampleAt(result.series.fog, frame, i);
      if (i < MAX_SEG) arr[i] = f;
      const m = hazeMats.current[i];
      if (m) m.opacity = Math.min(0.7, f * 1.1);
      ws += sampleAt(result.series.wind_speed_ms, frame, i);
    });
    const dir = sampleAngle(result.series.wind_dir_deg, frame);
    // wind blows towards (dir + 180): east = +x, north = -z in scene space
    const rad = ((dir + 180) % 360) * (Math.PI / 180);
    uniforms.uWind.value.set(Math.sin(rad), -Math.cos(rad));
    uniforms.uWindSpeed.value = ws / Math.max(1, segs.length);
    if (!reduced) uniforms.uTime.value += dt;
  });
  return (
    <group>
      {segs.map((s, i) => (
        <mesh key={s.id} geometry={s.haze} renderOrder={2}>
          <meshBasicMaterial ref={(el) => { hazeMats.current[i] = el; }} color="#dfe5e0" transparent opacity={0} depthWrite={false} />
        </mesh>
      ))}
      <points geometry={geo} renderOrder={3}>
        <shaderMaterial vertexShader={fogVert} fragmentShader={fogFrag} uniforms={uniforms} transparent depthWrite={false} />
      </points>
    </group>
  );
}

function HazardMarkers({ segs, result }: { segs: SegGeo[]; result: SimulationResult }) {
  const refs = useRef<(THREE.Group | null)[]>([]);
  const mats = useRef<(THREE.MeshStandardMaterial | null)[]>([]);
  const reduced = useUi((s) => s.reducedMotion);
  useFrame(({ clock }) => {
    const { frame } = usePlayback.getState();
    segs.forEach((s, i) => {
      const g = refs.current[i];
      if (!g) return;
      const r = sampleAt(result.series.risk, frame, i);
      const cat = categorize(r, result.thresholds);
      g.visible = cat === "High" || cat === "Critical";
      g.position.y = s.mid.y + 0.9 + (reduced ? 0 : Math.sin(clock.elapsedTime * 2 + i) * 0.06);
      mats.current[i]?.color.set(RISK_COLORS[cat]);
    });
  });
  return (
    <group>
      {segs.map((s, i) => (
        <group key={s.id} ref={(el) => { refs.current[i] = el; }} position={[s.mid.x, s.mid.y + 0.9, s.mid.z]} visible={false}>
          <mesh rotation={[Math.PI, 0, 0]}><coneGeometry args={[0.13, 0.32, 4]} /><meshStandardMaterial ref={(el) => { mats.current[i] = el; }} emissive="#5a1b16" /></mesh>
        </group>
      ))}
    </group>
  );
}

function Interventions({ segs, result, opt }: { segs: SegGeo[]; result: SimulationResult; opt: OptReport }) {
  const groups = useRef<Record<string, THREE.Group | null>>({});
  const unserved = useRef<(THREE.Mesh | null)[]>([]);
  const unservedSet = useMemo(() => new Set(opt.unserved_high_risk_segments ?? []), [opt]);
  const keys = useMemo(() => Array.from(new Set((opt.assignments ?? []).map((a) => a.intervention))), [opt]);
  useFrame(({ clock }) => {
    const { frame } = usePlayback.getState();
    const t = sampleScalar(result.times_h, frame);
    segs.forEach((s, i) => {
      const act = activeInterventions(opt.schedule, s.id, t, opt.period_hours);
      for (const k of keys) {
        const g = groups.current[`${s.id}:${k}`];
        if (!g) continue;
        g.visible = act.includes(k);
        if (k === "patrol" && g.visible) {
          const u = (Math.sin(clock.elapsedTime * 0.5 + i) + 1) / 2;
          const p = s.pts[Math.floor(u * (s.pts.length - 1))];
          g.position.set(p.x, p.y + 0.09, p.z);
        }
      }
      const u = unserved.current[i];
      if (u) {
        const r = sampleAt(result.series.risk, frame, i);
        u.visible = unservedSet.has(s.id) && r >= result.thresholds.high;
      }
    });
  });
  return (
    <group>
      {segs.map((s, i) => (
        <group key={s.id}>
          {unservedSet.has(s.id) && (
            <mesh geometry={s.halo} ref={(el) => { unserved.current[i] = el; }} position={[0, -0.004, 0]} visible={false}>
              <meshBasicMaterial color="#752e32" />
            </mesh>
          )}
          {keys.map((k, j) => {
            const off = (j - (keys.length - 1) / 2) * 0.5;
            const p = s.pts[Math.min(s.pts.length - 1, Math.floor(s.pts.length * 0.3))];
            return (
              <group key={k} ref={(el) => { groups.current[`${s.id}:${k}`] = el; }} position={k === "patrol" ? [p.x, p.y + 0.09, p.z] : [s.mid.x + off, s.mid.y + 0.45, s.mid.z]} visible={false}>
                {k === "signage" && <mesh rotation={[0, 0, 0]}><coneGeometry args={[0.17, 0.26, 3]} /><meshStandardMaterial color={INTERVENTION_COLORS.signage} emissive="#5c4a1b" /></mesh>}
                {k === "speed_reduction" && <mesh rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.15, 0.04, 8, 24]} /><meshStandardMaterial color={INTERVENTION_COLORS.speed_reduction} emissive="#2f4a3c" /></mesh>}
                {k === "patrol" && <mesh><boxGeometry args={[0.26, 0.12, 0.14]} /><meshStandardMaterial color={INTERVENTION_COLORS.patrol} emissive="#7a6a40" /></mesh>}
              </group>
            );
          })}
        </group>
      ))}
    </group>
  );
}

function SelectedLabel({ segs, result }: { segs: SegGeo[]; result: SimulationResult }) {
  const selected = usePlayback((s) => s.selected);
  const frame = usePlayback((s) => s.frame);
  const s = segs.find((x) => x.id === selected);
  if (!s) return null;
  const i = s.index;
  return (
    <Html position={[s.mid.x, s.mid.y + 1.35, s.mid.z]} center zIndexRange={[20, 0]}>
      <div className="pointer-events-none whitespace-nowrap bg-forest/90 text-ivory px-2 py-1 rounded-[2px] font-mono text-[11px] border-l-2 border-burnt">
        {result.network.segments[i].road_name ? `${result.network.segments[i].road_name} · ` : ""}{s.id} · {fmtVis(sampleAt(result.series.visibility_m, frame, i))} · risk {sampleAt(result.series.risk, frame, i).toFixed(0)}
      </div>
    </Html>
  );
}

// ------------------------------------------------------------------ camera

type Controls = CameraControls | null;
function CameraRig({ controlsRef, segs, frame, variant }: { controlsRef: MutableRefObject<Controls>; segs: SegGeo[]; frame: SceneFrame; variant: string }) {
  const nonce = usePlayback((s) => s.focusNonce);
  const reduced = useUi((s) => s.reducedMotion);
  const { camera } = useThree();
  useEffect(() => {
    const e = frame.extent;
    camera.position.set(e * 0.9, e * 0.85, e * 1.05);
    controlsRef.current?.setLookAt(e * 0.9, e * 0.85, e * 1.05, 0, 0, 0, false);
  }, [frame, camera, controlsRef]);
  useEffect(() => {
    if (!nonce) return;
    const sel = usePlayback.getState().selected;
    const s = segs.find((x) => x.id === sel);
    if (!s || !controlsRef.current) return;
    controlsRef.current.setLookAt(s.mid.x + 4, s.mid.y + 5, s.mid.z + 5.5, s.mid.x, s.mid.y, s.mid.z, !reduced);
  }, [nonce, segs, controlsRef, reduced]);
  useFrame((_, dt) => {
    if (variant === "landing" && controlsRef.current && !reduced) controlsRef.current.azimuthAngle += dt * 0.05;
  });
  return null;
}

function Clock({ autoplay }: { autoplay: boolean }) {
  useFrame((_, dt) => {
    const st = usePlayback.getState();
    if (autoplay && !st.playing && st.steps > 1) {
      if (st.frame >= st.steps - 1) st.setFrame(0);
      st.play();
    }
    st.advance(Math.min(dt, 0.1));
  });
  return null;
}

// ------------------------------------------------------------------ overlays

function TimeReadout({ result }: { result: SimulationResult }) {
  const frame = usePlayback((s) => s.frame);
  const t = sampleScalar(result.times_h, frame);
  const dir = sampleAngle(result.series.wind_dir_deg, frame);
  let ws = 0;
  for (let i = 0; i < result.network.segments.length; i++) ws += sampleAt(result.series.wind_speed_ms, frame, i);
  ws /= result.network.segments.length;
  const hh = Math.floor(t), mm = Math.round((t - hh) * 60);
  return (
    <div className="absolute top-3 left-3 bg-forest/85 text-ivory rounded-[3px] px-3 py-2 font-mono text-xs flex items-center gap-4 pointer-events-none">
      <div><div className="label-caps opacity-60">T+</div><div className="text-base">{hh}:{String(mm).padStart(2, "0")}</div></div>
      {result.weather && <div><div className="label-caps opacity-60">local</div><div className="text-base">{result.weather.times_local_sim[Math.min(result.weather.times_local_sim.length - 1, Math.round(frame))]?.slice(5).replace("T", " ")}</div></div>}
      <div className="flex items-center gap-2">
        <svg width="26" height="26" viewBox="-13 -13 26 26" aria-label={`wind from ${dir.toFixed(0)} degrees`}>
          <circle r="12" fill="none" stroke="currentColor" strokeOpacity="0.25" />
          <g transform={`rotate(${(dir + 180) % 360})`}><path d="M0 -10 L4 2 L0 -1 L-4 2 Z" fill="#bfddf7" /></g>
        </svg>
        <div><div className="label-caps opacity-60">wind</div><div>{ws.toFixed(1)} m/s · {dir.toFixed(0)}°</div></div>
      </div>
    </div>
  );
}

function Legend({ opt }: { opt?: OptReport | null }) {
  return (
    <div className="absolute bottom-3 left-3 bg-forest/85 text-ivory rounded-[3px] px-3 py-2 text-[11px] font-mono space-y-1.5 pointer-events-none">
      <div className="flex items-center gap-3">
        {(Object.keys(RISK_COLORS) as (keyof typeof RISK_COLORS)[]).map((k) => (
          <span key={k} className="flex items-center gap-1"><span className="inline-block w-3 h-1.5" style={{ background: RISK_COLORS[k] }} />{k}</span>
        ))}
      </div>
      <div className="flex items-center gap-3 opacity-85">
        <span className="flex items-center gap-1"><span className="inline-block size-2 rounded-full bg-glacier/80" />fog density (modelled)</span>
        <span className="flex items-center gap-1"><span className="text-vermilion">▼</span>high-risk now</span>
        {opt && opt.assignments.length > 0 && Object.entries(INTERVENTION_SHORT).map(([k, v]) => (
          <span key={k} className="flex items-center gap-1"><span className="inline-block size-2" style={{ background: INTERVENTION_COLORS[k] }} />{v}</span>
        ))}
        {opt && (opt.unserved_high_risk_segments?.length ?? 0) > 0 && <span className="flex items-center gap-1"><span className="inline-block w-3 h-1.5 bg-oxblood" />unserved</span>}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ public component

export default function RoadScene({ result, optimization, variant = "workspace", className = "", showFog = true }: Props) {
  const { frame, segs, W } = useSceneData(result);
  const real = result.mode === "real";
  const controlsRef = useRef<Controls>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const low = useUi((s) => s.lowQuality);
  const toggleQuality = useUi((s) => s.toggleQuality);
  const [full, setFull] = useState(false);
  const interactive = variant !== "landing";
  useEffect(() => () => segs.forEach((s) => { s.road.dispose(); s.haze.dispose(); s.hit.dispose(); s.halo.dispose(); }), [segs]);
  useEffect(() => {
    const on = () => setFull(document.fullscreenElement === wrap.current);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const e = frame.extent;
  const view = (kind: "reset" | "top" | "persp") => {
    const c = controlsRef.current;
    if (!c) return;
    if (kind === "top") c.setLookAt(0, e * 2.3, 0.01, 0, 0, 0, true);
    else if (kind === "persp") c.setLookAt(e * 1.25, e * 0.55, e * 0.6, 0, 0, 0, true);
    else c.setLookAt(e * 0.9, e * 0.85, e * 1.05, 0, 0, 0, true);
  };
  const focus = () => { const s = usePlayback.getState(); if (s.selected) s.select(s.selected, true); };
  const fullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else wrap.current?.requestFullscreen?.().catch(() => undefined);
  };

  return (
    <div ref={wrap} className={`relative overflow-hidden bg-[#dcebf7] ${className}`} data-testid="road-scene">
      <Canvas
        dpr={low ? 1 : [1, 1.75]}
        gl={{ antialias: !low, powerPreference: "high-performance", preserveDrawingBuffer: false }}
        camera={{ fov: 42, near: 0.1, far: 500, position: [e, e, e] }}
        onPointerMissed={() => interactive && usePlayback.getState().select(null, false)}
      >
        <color attach="background" args={["#dcebf7"]} />
        <fog attach="fog" args={["#dcebf7", e * 2.2, e * 5]} />
        <hemisphereLight args={["#f4f6f2", "#6f7d75", 0.9]} />
        <directionalLight position={[e, e * 1.6, e * 0.4]} intensity={1.15} color="#fffaf0" />
        <Terrain frame={frame} low={low} />
        {!real && <Trees frame={frame} segs={segs} low={low} />}
        {!low && !real && <Signs segs={segs} />}
        <Junctions result={result} frame={frame} w={W} />
        <Roads segs={segs} result={result} interactive={interactive} />
        {showFog && <Fog segs={segs} result={result} low={low} spread={real ? Math.max(0.6, W * 5) : 2.2} />}
        <HazardMarkers segs={segs} result={result} />
        {optimization && optimization.assignments && <Interventions segs={segs} result={result} opt={optimization} />}
        {interactive && <SelectedLabel segs={segs} result={result} />}
        <CameraControls ref={controlsRef} makeDefault minDistance={3} maxDistance={e * 5} maxPolarAngle={Math.PI / 2.15}
          enabled={interactive} smoothTime={0.35} />
        <CameraRig controlsRef={controlsRef} segs={segs} frame={frame} variant={variant} />
        <Clock autoplay={variant === "landing"} />
      </Canvas>

      {variant !== "landing" && <TimeReadout result={result} />}
      {variant !== "landing" && <Legend opt={optimization} />}
      {real && variant === "workspace" && (
        <div className="absolute top-3 right-16 bg-forest/85 text-ivory/80 rounded-[3px] px-2 py-1 font-mono text-[10px] pointer-events-none max-w-[34%] text-right">
          Roads © OpenStreetMap contributors · terrain: {result.geo?.elevation.available ? "Copernicus DEM" : "flat (elevation unavailable)"} · fog &amp; risk MODELLED
        </div>
      )}
      {interactive && (
        <div className="absolute top-3 right-3 flex flex-col gap-1">
          {[
            { icon: RotateCcw, label: "Reset camera", on: () => view("reset") },
            { icon: Square, label: "Top-down view", on: () => view("top") },
            { icon: Camera, label: "Perspective view", on: () => view("persp") },
            { icon: LocateFixed, label: "Focus selected segment", on: focus },
            { icon: Gauge, label: low ? "Switch to high quality" : "Switch to low quality (weaker hardware)", on: toggleQuality, active: low },
            { icon: full ? Minimize : Expand, label: full ? "Exit full screen" : "Full screen", on: fullscreen },
          ].map(({ icon: Icon, label, on, active }) => (
            <button key={label} onClick={on} title={label} aria-label={label}
              className={`size-8 grid place-items-center rounded-[3px] bg-forest/85 text-ivory hover:bg-forest ${active ? "ring-1 ring-burnt" : ""}`}>
              <Icon className="size-4" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
