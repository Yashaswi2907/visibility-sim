import "maplibre-gl/dist/maplibre-gl.css";
import maplibregl, { type GeoJSONSource, type LngLatBoundsLike, type Map as MlMap } from "maplibre-gl";
import { Mountain, Pause, Play, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Level, PlaceRef, RouteOption, RouteSegment } from "../../types/api";
import { LEVEL_COLOR } from "./RouteMap";

/**
 * Real 3D map of the routes: OpenStreetMap streets draped over real terrain.
 *  - Elevation: Terrain Tiles on AWS Open Data (Mapzen terrarium encoding, public S3 bucket, free).
 *  - Streets: OpenStreetMap standard tiles (attribution shown, light use per the OSMF tile policy).
 *  - Routes: the routing provider's real geometry; the selected route is coloured by VisibilitySim's modelled risk.
 * Not Google Earth/Photorealistic 3D (that needs a billed Google Map Tiles API key).
 */
const TERRAIN_TILES = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
const OSM_TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

const ll = (c: [number, number]): [number, number] => [c[1], c[0]];   // our coords are [lat, lon]

function boundsOf(coords: [number, number][]): LngLatBoundsLike {
  let w = 180, s = 90, e = -180, n = -90;
  for (const [la, lo] of coords) { w = Math.min(w, lo); e = Math.max(e, lo); s = Math.min(s, la); n = Math.max(n, la); }
  return [[w, s], [e, n]];
}

function bearing(a: [number, number], b: [number, number]) {
  const toR = Math.PI / 180, y = Math.sin((b[0] - a[0]) * toR) * Math.cos(b[1] * toR);
  const x = Math.cos(a[1] * toR) * Math.sin(b[1] * toR) - Math.sin(a[1] * toR) * Math.cos(b[1] * toR) * Math.cos((b[0] - a[0]) * toR);
  return (Math.atan2(y, x) * 180) / Math.PI;
}

export default function TerrainMap3D({ routes, selected, recommended, origin, destination, onSelectSegment, onSelectRoute, className = "" }: {
  routes: RouteOption[]; selected: number; recommended: number; origin: PlaceRef; destination: PlaceRef;
  onSelectSegment?: (s: RouteSegment | null) => void; onSelectRoute?: (i: number) => void; className?: string;
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [flying, setFlying] = useState(false);
  const fly = useRef<number | null>(null);
  const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  const sel = routes.find((r) => r.index === selected) ?? routes[0];
  const data = useMemo(() => {
    const others = { type: "FeatureCollection" as const, features: routes.filter((r) => r.index !== sel.index).map((r) => ({
      type: "Feature" as const, properties: { index: r.index, rec: r.index === recommended ? 1 : 0 },
      geometry: { type: "LineString" as const, coordinates: r.coords.map(ll) } })) };
    const segs = { type: "FeatureCollection" as const, features: (sel.segments ?? []).map((s) => ({
      type: "Feature" as const, properties: { id: s.id, color: LEVEL_COLOR[s.level as Level] },
      geometry: { type: "LineString" as const, coordinates: s.coords.map(ll) } })) };
    const plain = { type: "FeatureCollection" as const, features: sel.segments?.length ? [] : [{
      type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates: sel.coords.map(ll) } }] };
    return { others, segs, plain };
  }, [routes, sel, recommended]);

  // ---------------------------------------------------------------- create the map once
  useEffect(() => {
    if (!el.current) return;
    let m: MlMap;
    try {
      m = new maplibregl.Map({
        container: el.current,
        style: {
          version: 8,
          sources: {
            osm: { type: "raster", tiles: [OSM_TILES], tileSize: 256, maxzoom: 19,
              attribution: "© <a href='https://www.openstreetmap.org/copyright'>OpenStreetMap</a> contributors" },
            dem: { type: "raster-dem", tiles: [TERRAIN_TILES], encoding: "terrarium", tileSize: 256, maxzoom: 14,
              attribution: "Terrain: <a href='https://registry.opendata.aws/terrain-tiles/'>Terrain Tiles on AWS Open Data</a>" },
            shade: { type: "raster-dem", tiles: [TERRAIN_TILES], encoding: "terrarium", tileSize: 256, maxzoom: 14 },
          },
          layers: [
            { id: "sky-bg", type: "background", paint: { "background-color": "#dcebf7" } },
            { id: "osm", type: "raster", source: "osm", paint: { "raster-saturation": -0.25, "raster-contrast": 0.05 } },
            { id: "hillshade", type: "hillshade", source: "shade", paint: { "hillshade-shadow-color": "#3d5a80", "hillshade-highlight-color": "#ffffff", "hillshade-exaggeration": 0.35 } },
          ],
          terrain: { source: "dem", exaggeration: 1.4 },
          sky: { "sky-color": "#bfddf7", "horizon-color": "#edf6fa", "fog-color": "#edf6fa", "sky-horizon-blend": 0.6, "horizon-fog-blend": 0.6, "fog-ground-blend": 0.4 },
        },
        bounds: boundsOf(routes.flatMap((r) => r.coords)),
        fitBoundsOptions: { padding: 60 },
        pitch: 58, bearing: -15, maxPitch: 80,
        attributionControl: { compact: true },
      });
    } catch {
      setFailed("Your browser could not start the 3D map (WebGL is required).");
      return;
    }
    map.current = m;
    m.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
    m.addControl(new maplibregl.TerrainControl({ source: "dem", exaggeration: 1.4 }), "top-right");
    m.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-left");
    m.on("error", (e) => { if (String(e.error?.message ?? "").includes("WebGL")) setFailed("The 3D map could not render in this browser."); });
    // add the routes as soon as the style is parsed, so they appear without waiting for every tile
    m.once("style.load", () => {
      m.addSource("others", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addSource("segs", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addSource("plain", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "others", type: "line", source: "others", layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#7f9cc4", "line-width": 4, "line-opacity": 0.85, "line-dasharray": [2, 1.2] } });
      m.addLayer({ id: "sel-casing", type: "line", source: "segs", layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#102747", "line-width": 9, "line-opacity": 0.55 } });
      m.addLayer({ id: "sel", type: "line", source: "segs", layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": ["get", "color"], "line-width": 6 } });
      m.addLayer({ id: "plain", type: "line", source: "plain", layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#397bc4", "line-width": 6 } });
      const mk = (label: string, bg: string) => { const d = document.createElement("div");
        d.className = "grid place-items-center size-7 rounded-full border-[3px] border-white text-white text-xs font-bold shadow-lg"; d.style.background = bg; d.textContent = label; return d; };
      new maplibregl.Marker({ element: mk("A", "#102747") }).setLngLat([origin.lon, origin.lat]).setPopup(new maplibregl.Popup({ offset: 16 }).setText(origin.name)).addTo(m);
      new maplibregl.Marker({ element: mk("B", "#397bc4") }).setLngLat([destination.lon, destination.lat]).setPopup(new maplibregl.Popup({ offset: 16 }).setText(destination.name)).addTo(m);
      m.fitBounds(boundsOf(routes.flatMap((r) => r.coords)), { padding: 70, duration: 0 });
      m.jumpTo({ pitch: 58, bearing: -15 });
      m.on("mouseenter", "sel", () => { m.getCanvas().style.cursor = "pointer"; });
      m.on("mouseleave", "sel", () => { m.getCanvas().style.cursor = ""; });
      m.on("mouseenter", "others", () => { m.getCanvas().style.cursor = "pointer"; });
      m.on("mouseleave", "others", () => { m.getCanvas().style.cursor = ""; });
      setReady(true);
    });
    return () => { if (fly.current) cancelAnimationFrame(fly.current); m.remove(); map.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------------------------------------------------------------- data + interactions
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    (m.getSource("others") as GeoJSONSource).setData(data.others);
    (m.getSource("segs") as GeoJSONSource).setData(data.segs);
    (m.getSource("plain") as GeoJSONSource).setData(data.plain);
    const clickSeg = (e: maplibregl.MapLayerMouseEvent) => {
      const id = e.features?.[0]?.properties?.id as string | undefined;
      onSelectSegment?.(sel.segments?.find((s) => s.id === id) ?? null);
    };
    const clickOther = (e: maplibregl.MapLayerMouseEvent) => {
      const i = Number(e.features?.[0]?.properties?.index);
      if (Number.isFinite(i)) onSelectRoute?.(i);
    };
    m.on("click", "sel", clickSeg);
    m.on("click", "others", clickOther);
    return () => { m.off("click", "sel", clickSeg); m.off("click", "others", clickOther); };
  }, [data, ready, sel, onSelectSegment, onSelectRoute]);

  const reset = () => {
    stopFly();
    const m = map.current;
    if (!m) return;
    m.fitBounds(boundsOf(sel.coords), { padding: 70, duration: 0 });
    const target = { center: m.getCenter(), zoom: m.getZoom() };
    m.easeTo({ ...target, pitch: 58, bearing: -15, duration: reduced ? 0 : 1200 });
  };
  const stopFly = () => { if (fly.current) cancelAnimationFrame(fly.current); fly.current = null; setFlying(false); };
  const startFly = () => {
    const m = map.current;
    if (!m) return;
    if (flying) { stopFly(); return; }
    const pts = sel.coords.map(ll);
    if (pts.length < 2) return;
    // cumulative distance (in degrees, fine for pacing) so the camera moves at a steady speed
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const total = cum[cum.length - 1] || 1;
    const durationMs = Math.min(60000, Math.max(15000, total * 9000));
    let t0: number | null = null, j = 0, smoothB = m.getBearing();
    setFlying(true);
    const step = (now: number) => {
      t0 ??= now;
      const d = Math.min(1, (now - t0) / durationMs) * total;
      while (j < cum.length - 2 && cum[j + 1] < d) j++;
      const f = (d - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]);
      const p: [number, number] = [pts[j][0] + (pts[j + 1][0] - pts[j][0]) * f, pts[j][1] + (pts[j + 1][1] - pts[j][1]) * f];
      const ahead = pts[Math.min(pts.length - 1, j + 6)];
      const target = bearing(p, ahead);
      let diff = ((target - smoothB + 540) % 360) - 180;
      smoothB += diff * 0.04;
      m.jumpTo({ center: p, zoom: 12.2, pitch: 68, bearing: smoothB });
      if (d < total) fly.current = requestAnimationFrame(step); else stopFly();
    };
    fly.current = requestAnimationFrame(step);
  };

  return (
    <div className={className || "relative"} data-testid="terrain-3d">
      {/* inline size: maplibre's CSS sets .maplibregl-map { position: relative }, which would collapse it */}
      <div ref={el} style={{ position: "absolute", inset: 0 }} />
      {failed && <div className="absolute inset-0 grid place-items-center bg-[#edf6fa] text-[#102747] p-6 text-center text-sm">{failed}</div>}
      {!failed && (
        <div className="absolute left-3 top-3 z-10 flex flex-col gap-2 items-start">
          <div className="bg-white/90 backdrop-blur rounded-[10px] shadow px-3 py-2 text-[12px] text-[#102747] max-w-[260px]">
            <div className="flex items-center gap-1.5 font-semibold"><Mountain className="size-4 text-[#397bc4]" />3D terrain map</div>
            <div className="opacity-75 mt-0.5">Real elevation (AWS Terrain Tiles) and OpenStreetMap streets. Drag with right-click or Ctrl to tilt and rotate.</div>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={startFly} disabled={!ready}
              className="h-9 px-3 rounded-[8px] bg-[#397bc4] text-white text-sm font-semibold flex items-center gap-1.5 shadow hover:bg-[#2f69aa] disabled:opacity-50">
              {flying ? <Pause className="size-4" /> : <Play className="size-4" />}{flying ? "Stop" : `Fly along ${sel.name}`}</button>
            <button type="button" onClick={reset} disabled={!ready}
              className="h-9 px-3 rounded-[8px] bg-white text-[#102747] text-sm font-medium border border-[#a9c8e9] flex items-center gap-1.5 shadow disabled:opacity-50">
              <RotateCcw className="size-4" />Overview</button>
          </div>
        </div>
      )}
    </div>
  );
}
