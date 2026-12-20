import * as THREE from "three";
import type { SimulationResult } from "../../types/api";

/** Base scale: 1 scene unit = 100 m horizontally; vertical exaggeration keeps relief readable.
 *  Large areas (long routes) are scaled down so the whole scene stays inside the camera's range. */
export const SCALE = 1 / 100;
export const VERT = 1.6;
/** Largest horizontal span of a scene, in scene units (≈ a 8 km area at the base scale). */
export const MAX_SPAN = 80;

export interface SceneFrame {
  cx: number; cy: number; baseZ: number;
  toScene: (x: number, y: number, z: number) => THREE.Vector3;
  height: (sx: number, sz: number) => number; // terrain height at scene coords
  extent: number;                              // half-size of the terrain in scene units
  scale: number;                               // scene units per metre (horizontal)
  metresPerUnit: number;
  samples: Float32Array;                       // scene-space (x, z, h) samples used for IDW
}

/** Mulberry32 — deterministic decoration placement for a given network. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildFrame(result: SimulationResult): SceneFrame {
  const [x0, y0, x1, y1] = result.network.bbox;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const allZ = result.network.segments.flatMap((s) => s.polyline.map((p) => p[2]));
  const baseZ = allZ.length ? allZ.reduce((a, b) => Math.min(a, b), Infinity) : 0;
  const span = Math.max(x1 - x0, y1 - y0, 1);
  const scale = Math.min(SCALE, MAX_SPAN / span);
  // when shrunk, exaggerate height more (sqrt of the shrink factor) so hills/mountains stay legible
  const vscale = scale * VERT * Math.sqrt(SCALE / scale);
  const toScene = (x: number, y: number, z: number) => new THREE.Vector3((x - cx) * scale, (z - baseZ) * vscale, -(y - cy) * scale);

  // IDW samples from every polyline vertex so the terrain passes through the roads
  const pts: number[] = [];
  for (const s of result.network.segments) for (const p of s.polyline) {
    const v = toScene(p[0], p[1], p[2]);
    pts.push(v.x, v.z, v.y);
  }
  const samples = new Float32Array(pts);
  const n = samples.length / 3;
  const meanH = n ? pts.filter((_, i) => i % 3 === 2).reduce((a, b) => a + b, 0) / n : 0;
  // uniform grid of sample buckets so IDW stays fast for large real road networks
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, samples[i * 3]); maxX = Math.max(maxX, samples[i * 3]);
    minZ = Math.min(minZ, samples[i * 3 + 1]); maxZ = Math.max(maxZ, samples[i * 3 + 1]);
  }
  const cells = Math.max(1, Math.min(64, Math.round(Math.sqrt(n / 4))));
  const cw = Math.max((maxX - minX) / cells, (maxZ - minZ) / cells, 1e-6);
  const buckets = new Map<number, number[]>();
  const cellOf = (x: number, z: number) => [Math.floor((x - minX) / cw), Math.floor((z - minZ) / cw)];
  for (let i = 0; i < n; i++) {
    const [cx_, cz_] = cellOf(samples[i * 3], samples[i * 3 + 1]);
    const k = cx_ * 4096 + cz_;
    const b = buckets.get(k);
    if (b) b.push(i); else buckets.set(k, [i]);
  }
  const height = (sx: number, sz: number) => {
    if (!n) return 0;
    const [cx_, cz_] = cellOf(sx, sz);
    let num = 0, den = 0, found = 0;
    for (let r = 1; r <= cells + 2 && found < 6; r++) {
      num = 0; den = 0; found = 0;
      for (let a = cx_ - r; a <= cx_ + r; a++) for (let b = cz_ - r; b <= cz_ + r; b++) {
        const list = buckets.get(a * 4096 + b);
        if (!list) continue;
        for (const i of list) {
          const dx = samples[i * 3] - sx, dz = samples[i * 3 + 1] - sz;
          const d2 = dx * dx + dz * dz;
          if (d2 < 1e-6) return samples[i * 3 + 2];
          const w = 1 / (d2 * d2);
          num += w * samples[i * 3 + 2];
          den += w;
          found++;
        }
      }
    }
    return den > 0 ? num / den : meanH;
  };
  const extent = span * scale * 0.5 + 6;
  return { cx, cy, baseZ, toScene, height, extent, samples, scale, metresPerUnit: 1 / scale };
}

/** Flat ribbon along a polyline (scene coordinates), lifted `lift` above the terrain. */
export function ribbon(points: THREE.Vector3[], width: number, frame: SceneFrame, lift: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  const uv: number[] = [];
  let acc = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
    const dir = new THREE.Vector3(b.x - a.x, 0, b.z - a.z).normalize();
    const nrm = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(width / 2);
    if (i > 0) acc += p.distanceTo(points[i - 1]);
    for (const sgn of [-1, 1]) {
      const x = p.x + nrm.x * sgn, z = p.z + nrm.z * sgn;
      pos.push(x, frame.height(x, z) + lift, z);
      uv.push(sgn < 0 ? 0 : 1, acc);
    }
    if (i < points.length - 1) {
      const k = i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Dense resampling of a polyline for smooth ribbons. */
export function resample(points: THREE.Vector3[], every = 0.25): THREE.Vector3[] {
  const curve = new THREE.CatmullRomCurve3(points, false, "centripetal");
  const len = curve.getLength();
  return curve.getSpacedPoints(Math.max(8, Math.ceil(len / every)));
}

/** Linear interpolation of a [time][segment] series at a fractional frame. */
export function sampleAt(series: number[][], frame: number, i: number): number {
  const k = Math.floor(frame);
  const t = frame - k;
  const a = series[Math.min(k, series.length - 1)][i];
  const b = series[Math.min(k + 1, series.length - 1)][i];
  return a + (b - a) * t;
}

export function sampleScalar(series: number[], frame: number): number {
  const k = Math.floor(frame);
  const t = frame - k;
  const a = series[Math.min(k, series.length - 1)];
  const b = series[Math.min(k + 1, series.length - 1)];
  return a + (b - a) * t;
}

/** Circular interpolation for wind direction (degrees). */
export function sampleAngle(series: number[], frame: number): number {
  const k = Math.floor(frame);
  const t = frame - k;
  const a = series[Math.min(k, series.length - 1)];
  const b = series[Math.min(k + 1, series.length - 1)];
  const d = ((b - a + 540) % 360) - 180;
  return (a + d * t + 360) % 360;
}
