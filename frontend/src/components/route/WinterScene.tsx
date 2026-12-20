/** Lightweight decorative 3D winter road (hero + analysis background). It shows no data: it is an illustration,
 * never presented as a map. Low power / reduced motion → a still frame. */
import { Canvas, useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { useUi } from "../../store";

function Road({ moving }: { moving: boolean }) {
  const dashes = useRef<THREE.Group>(null);
  const car = useRef<THREE.Group>(null);
  const glow = useRef<THREE.Mesh>(null);
  const curve = useMemo(() => new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 6), new THREE.Vector3(0.6, 0, 0), new THREE.Vector3(-1.2, 0, -8), new THREE.Vector3(1.5, 0, -18),
    new THREE.Vector3(-0.5, 0.4, -32), new THREE.Vector3(2.5, 1.2, -50),
  ]), []);
  const roadGeo = useMemo(() => {
    const pts = curve.getPoints(160);
    const pos: number[] = [];
    const idx: number[] = [];
    pts.forEach((p, i) => {
      const t = curve.getTangent(i / 160);
      const n = new THREE.Vector3(-t.z, 0, t.x).normalize().multiplyScalar(1.15);
      pos.push(p.x + n.x, p.y + 0.01, p.z + n.z, p.x - n.x, p.y + 0.01, p.z - n.z);
      if (i < pts.length - 1) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }, [curve]);
  const glowGeo = useMemo(() => new THREE.TubeGeometry(curve, 200, 0.05, 6, false), [curve]);
  const progress = useRef(0);
  useFrame((_, dt) => {
    if (!moving) return;
    progress.current = (progress.current + dt * 0.035) % 1;
    if (car.current) {
      const p = curve.getPoint(0.06 + progress.current * 0.8);
      const t = curve.getTangent(0.06 + progress.current * 0.8);
      car.current.position.set(p.x + 0.35, p.y + 0.12, p.z);
      car.current.rotation.y = Math.atan2(t.x, t.z);
    }
    if (glow.current) {
      const m = glow.current.material as THREE.MeshBasicMaterial;
      m.opacity = 0.55 + 0.35 * Math.sin(performance.now() / 600);
      glow.current.geometry.setDrawRange(0, Math.floor(glowGeo.index!.count * Math.min(1, 0.15 + progress.current * 1.4)));
    }
  });
  return (
    <group>
      <mesh geometry={roadGeo}><meshStandardMaterial color="#1c2f45" roughness={0.9} /></mesh>
      <mesh ref={glow} geometry={glowGeo}><meshBasicMaterial color="#397bc4" transparent opacity={0.8} /></mesh>
      <group ref={dashes}>
        {Array.from({ length: 40 }, (_, i) => {
          const p = curve.getPoint(i / 40);
          return <mesh key={i} position={[p.x, p.y + 0.02, p.z]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[0.06, 0.35]} /><meshBasicMaterial color="#f8fafd" /></mesh>;
        })}
      </group>
      <group ref={car} position={[0.35, 0.12, 4]}>
        <mesh><boxGeometry args={[0.32, 0.16, 0.6]} /><meshStandardMaterial color="#397bc4" metalness={0.3} roughness={0.4} /></mesh>
        <mesh position={[0, 0.12, -0.05]}><boxGeometry args={[0.26, 0.1, 0.3]} /><meshStandardMaterial color="#102747" /></mesh>
        <pointLight position={[0, 0.1, -0.5]} color="#fff6d8" intensity={2.5} distance={4} />
      </group>
    </group>
  );
}

function Snow({ moving, count }: { moving: boolean; count: number }) {
  const ref = useRef<THREE.Points>(null);
  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const p = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) { p[i * 3] = (Math.random() - 0.5) * 30; p[i * 3 + 1] = Math.random() * 10; p[i * 3 + 2] = -Math.random() * 45 + 6; }
    g.setAttribute("position", new THREE.BufferAttribute(p, 3));
    return g;
  }, [count]);
  useFrame((_, dt) => {
    if (!moving || !ref.current) return;
    const a = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < count; i++) {
      let y = a.getY(i) - dt * (0.6 + (i % 5) * 0.12);
      if (y < 0) y = 10;
      a.setY(i, y);
      a.setX(i, a.getX(i) + Math.sin(performance.now() / 1500 + i) * dt * 0.1);
    }
    a.needsUpdate = true;
  });
  return <points ref={ref} geometry={geo}><pointsMaterial color="#ffffff" size={0.07} transparent opacity={0.85} depthWrite={false} /></points>;
}

function FogLayers({ moving }: { moving: boolean }) {
  const g = useRef<THREE.Group>(null);
  useFrame((_, dt) => { if (moving && g.current) g.current.children.forEach((c, i) => { c.position.x += dt * (0.12 + i * 0.03) * (i % 2 ? -1 : 1); if (Math.abs(c.position.x) > 9) c.position.x *= -0.9; }); });
  return (
    <group ref={g}>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <mesh key={i} position={[(i - 3) * 3, 0.6 + (i % 3) * 0.35, -6 - i * 6]} rotation={[0, 0, 0]}>
          <planeGeometry args={[16, 2.2]} /><meshBasicMaterial color="#dff4f8" transparent opacity={0.12} depthWrite={false} />
        </mesh>
      ))}
    </group>
  );
}

function Mountains({ day }: { day?: boolean }) {
  const shapes = useMemo(() => Array.from({ length: 9 }, (_, i) => ({ x: (i - 4) * 9 + (i % 2) * 3, h: 6 + ((i * 7) % 5) * 2.2, z: -60 - (i % 3) * 8 })), []);
  return (
    <group>
      {shapes.map((s, i) => (
        <group key={i} position={[s.x, 0, s.z]}>
          <mesh position={[0, s.h / 2, 0]}><coneGeometry args={[s.h * 0.9, s.h, 4]} /><meshStandardMaterial color={day ? "#8fb2d9" : "#2b4a6b"} flatShading /></mesh>
          <mesh position={[0, s.h * 0.86, 0]}><coneGeometry args={[s.h * 0.26, s.h * 0.3, 4]} /><meshStandardMaterial color="#f8fafd" flatShading /></mesh>
        </group>
      ))}
    </group>
  );
}

export default function WinterScene({ className = "", dense = false, day = false }: { className?: string; dense?: boolean; day?: boolean }) {
  const reduced = useUi((s) => s.reducedMotion);
  const low = useUi((s) => s.lowQuality);
  const moving = !reduced;
  return (
    <div className={`pointer-events-none ${className}`} aria-hidden>
      <Canvas dpr={low ? 1 : [1, 1.5]} camera={{ position: [0, 2.2, 8], fov: 55 }} frameloop={moving ? "always" : "demand"}
        gl={{ antialias: !low, powerPreference: "low-power" }}>
        <color attach="background" args={[day ? "#cfe4f8" : "#102747"]} />
        <fog attach="fog" args={[day ? "#dceafa" : "#16324d", 10, 62]} />
        <hemisphereLight args={["#bfefff", day ? "#a9c8e9" : "#102747", day ? 1.1 : 0.9]} />
        <directionalLight position={[6, 8, 4]} intensity={day ? 1.1 : 0.7} color={day ? "#ffffff" : "#ffd9b0"} />
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, -20]}><planeGeometry args={[120, 120]} /><meshStandardMaterial color="#dbeef4" roughness={1} /></mesh>
        <Mountains day={day} />
        <Road moving={moving} />
        <FogLayers moving={moving} />
        <Snow moving={moving} count={low ? 300 : dense ? 1400 : 800} />
      </Canvas>
    </div>
  );
}
