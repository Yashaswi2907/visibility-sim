/** Route map on a REAL basemap: Google Maps (Maps JavaScript API) when a working key is configured, otherwise
 * OpenStreetMap tiles through Leaflet. Both are genuine maps with real labels. Nothing here draws a fake basemap.
 * Routes and segments are the provider's geometries; colours are the model's arrival-time risk. */
import type * as Leaflet from "leaflet";
import { Layers, LocateFixed, Maximize2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { loadGoogleMaps, markMapsVerified, useMapsStatus } from "../../services/googleMaps";
import type { Level, RouteOption, RouteSegment } from "../../types/api";

export const LEVEL_COLOR: Record<Level, string> = { low: "#2fbf71", moderate: "#f2b134", high: "#f07a2a", critical: "#e23d3d" };
const ALT_COLOR = "#6d8aa8";
const REC_COLOR = "#12c8b8";

export type ColourMode = "risk" | "visibility";
function visColour(v: number) {
  return v < 200 ? LEVEL_COLOR.critical : v < 500 ? LEVEL_COLOR.high : v < 1000 ? LEVEL_COLOR.moderate : LEVEL_COLOR.low;
}

interface Props {
  routes: RouteOption[];
  selected: number | null;
  recommended?: number | null;
  onSelectRoute?: (i: number) => void;
  selectedSegment?: string | null;
  onSelectSegment?: (s: RouteSegment | null) => void;
  focus?: { coords: [number, number][]; nonce: number } | null;
  origin?: { lat: number; lon: number; name: string } | null;
  destination?: { lat: number; lon: number; name: string } | null;
  colour?: ColourMode;
  className?: string;
}

type Engine = "loading" | "google" | "leaflet";

function boundsOf(pts: [number, number][]) {
  let s = 90, w = 180, n = -90, e = -180;
  for (const [a, b] of pts) { s = Math.min(s, a); n = Math.max(n, a); w = Math.min(w, b); e = Math.max(e, b); }
  return { south: s, west: w, north: n, east: e };
}

export default function RouteMap({ routes, selected, recommended, onSelectRoute, selectedSegment, onSelectSegment, focus,
  origin, destination, colour = "risk", className = "" }: Props) {
  const div = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<Engine>("loading");
  const gmap = useRef<google.maps.Map | null>(null);
  const lmap = useRef<Leaflet.Map | null>(null);
  const L = useRef<typeof Leaflet | null>(null);
  const drawn = useRef<{ remove: () => void }[]>([]);
  const fittedKey = useRef<string>("");
  const status = useMapsStatus((s) => s.status);
  const [mapType, setMapType] = useState<"roadmap" | "hybrid">("roadmap");
  const cb = useRef({ onSelectRoute, onSelectSegment });
  cb.current = { onSelectRoute, onSelectSegment };

  // ---------------------------------------------------------------- choose engine
  useEffect(() => {
    let live = true;
    const useLeaflet = async () => {
      if (!live || !div.current || lmap.current) return;
      const mod = await import("leaflet");
      if (!live || !div.current) return;
      L.current = mod;
      gmap.current = null;
      div.current.innerHTML = "";
      const m = mod.map(div.current, { zoomControl: true, attributionControl: true, worldCopyJump: true }).setView([28.6, 77.2], 6);
      mod.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(m);
      lmap.current = m;
      setEngine("leaflet");
    };
    loadGoogleMaps().then((libs) => {
      if (!live || !div.current) return;
      const m = new libs.maps.Map(div.current, {
        center: { lat: 28.6, lng: 77.2 }, zoom: 6, mapTypeId: "roadmap", clickableIcons: false, gestureHandling: "greedy",
        streetViewControl: false, mapTypeControl: false, fullscreenControl: false,
      });
      libs.core.event.addListenerOnce(m, "tilesloaded", () => markMapsVerified());
      gmap.current = m;
      setEngine("google");
    }).catch(() => { void useLeaflet(); });
    return () => { live = false; };
  }, []);
  // Google can reject the key after loading (gm_authFailure) → switch to the OpenStreetMap map
  useEffect(() => {
    if ((status === "auth_failed" || status === "load_failed") && engine === "google" && div.current) {
      setEngine("loading");
      (async () => {
        const mod = await import("leaflet");
        if (!div.current) return;
        L.current = mod;
        gmap.current = null;
        div.current.innerHTML = "";
        const m = mod.map(div.current).setView([28.6, 77.2], 6);
        mod.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        }).addTo(m);
        lmap.current = m;
        setEngine("leaflet");
      })();
    }
  }, [status, engine]);
  useEffect(() => { gmap.current?.setMapTypeId(mapType); }, [mapType, engine]);

  // ---------------------------------------------------------------- draw
  const order = useMemo(() => {
    const idx = routes.map((r) => r.index).filter((i) => i !== selected);
    return selected != null ? [...idx, selected] : idx;      // selected route drawn last (on top)
  }, [routes, selected]);

  useEffect(() => {
    if (engine === "loading") return;
    drawn.current.forEach((d) => d.remove());
    drawn.current = [];
    const add = (path: [number, number][], opt: { color: string; weight: number; opacity: number; dash?: boolean; z: number },
      onClick?: () => void) => {
      if (engine === "google" && gmap.current) {
        const pl = new google.maps.Polyline({
          map: gmap.current, path: path.map(([a, b]) => ({ lat: a, lng: b })), strokeColor: opt.color, strokeWeight: opt.weight,
          strokeOpacity: opt.dash ? 0 : opt.opacity, zIndex: opt.z, clickable: !!onClick,
          icons: opt.dash ? [{ icon: { path: "M 0,-1 0,1", strokeOpacity: opt.opacity, scale: 3 }, offset: "0", repeat: "14px" }] : undefined,
        });
        if (onClick) pl.addListener("click", onClick);
        drawn.current.push({ remove: () => pl.setMap(null) });
      } else if (engine === "leaflet" && lmap.current && L.current) {
        const pl = L.current.polyline(path, { color: opt.color, weight: opt.weight, opacity: opt.opacity, dashArray: opt.dash ? "6 8" : undefined,
          interactive: !!onClick }).addTo(lmap.current);
        if (onClick) pl.on("click", onClick);
        drawn.current.push({ remove: () => pl.remove() });
      }
    };
    const marker = (p: { lat: number; lon: number; name: string }, label: string, color: string) => {
      if (engine === "google" && gmap.current) {
        const m = new google.maps.Marker({
          map: gmap.current, position: { lat: p.lat, lng: p.lon }, title: p.name, zIndex: 999,
          label: { text: label, color: "#ffffff", fontWeight: "700" },
          icon: { path: google.maps.SymbolPath.CIRCLE, scale: 13, fillColor: color, fillOpacity: 1, strokeColor: "#ffffff", strokeWeight: 3 },
        });
        drawn.current.push({ remove: () => m.setMap(null) });
      } else if (engine === "leaflet" && lmap.current && L.current) {
        const m = L.current.marker([p.lat, p.lon], {
          title: p.name,
          icon: L.current.divIcon({ className: "", iconSize: [28, 28], iconAnchor: [14, 14],
            html: `<div style="width:28px;height:28px;border-radius:50%;background:${color};border:3px solid #fff;color:#fff;font:700 13px/22px sans-serif;text-align:center;box-shadow:0 2px 6px rgba(0,0,0,.3)">${label}</div>` }),
        }).addTo(lmap.current);
        drawn.current.push({ remove: () => m.remove() });
      }
    };
    for (const i of order) {
      const r = routes.find((x) => x.index === i);
      if (!r) continue;
      const isSel = i === selected;
      if (!isSel) {
        add(r.coords, { color: i === recommended ? REC_COLOR : ALT_COLOR, weight: 6, opacity: r.evaluated ? 0.75 : 0.5, dash: !r.evaluated, z: 1 },
          () => cb.current.onSelectRoute?.(i));
        continue;
      }
      add(r.coords, { color: "#ffffff", weight: 12, opacity: 0.95, z: 5 });
      if (!r.segments?.length) {
        add(r.coords, { color: i === recommended ? REC_COLOR : ALT_COLOR, weight: 7, opacity: 1, dash: !r.evaluated, z: 6 });
        continue;
      }
      for (const s of r.segments) {
        const c = colour === "visibility" ? visColour(s.visibility_m) : LEVEL_COLOR[s.level];
        const hl = s.id === selectedSegment;
        if (hl) add(s.coords, { color: "#0b1b2e", weight: 14, opacity: 0.9, z: 7 });
        add(s.coords, { color: c, weight: hl ? 9 : 7, opacity: 1, z: 8 }, () => cb.current.onSelectSegment?.(s));
      }
    }
    if (origin) marker(origin, "A", "#0fb8a9");
    if (destination) marker(destination, "B", "#ff7a2f");
    // fit to all routes once per data set
    const key = routes.map((r) => `${r.index}:${r.coords.length}`).join("|") + (origin ? `${origin.lat}` : "") + (destination ? `${destination.lat}` : "");
    if (key && key !== fittedKey.current) {
      const pts = routes.flatMap((r) => r.coords);
      if (origin) pts.push([origin.lat, origin.lon]);
      if (destination) pts.push([destination.lat, destination.lon]);
      if (pts.length) {
        const b = boundsOf(pts);
        if (engine === "google" && gmap.current) gmap.current.fitBounds(b, 48);
        if (engine === "leaflet" && lmap.current) lmap.current.fitBounds([[b.south, b.west], [b.north, b.east]], { padding: [40, 40] });
        fittedKey.current = key;
      }
    }
  }, [engine, routes, order, selected, recommended, selectedSegment, colour, origin, destination]);

  useEffect(() => {
    if (!focus || focus.coords.length === 0) return;
    const b = boundsOf(focus.coords);
    const pad = 0.02;
    if (engine === "google" && gmap.current) gmap.current.fitBounds({ south: b.south - pad, west: b.west - pad, north: b.north + pad, east: b.east + pad }, 40);
    if (engine === "leaflet" && lmap.current) lmap.current.fitBounds([[b.south - pad, b.west - pad], [b.north + pad, b.east + pad]]);
  }, [focus, engine]);

  const fullscreen = () => { div.current?.parentElement?.requestFullscreen?.().catch(() => undefined); };

  return (
    <div className={`bg-[#dbe9ef] ${className || "relative"}`} data-testid="route-map" data-engine={engine}>
      <div ref={div} className="absolute inset-0" />
      {engine === "loading" && <div className="absolute inset-0 grid place-items-center text-sm text-forest/60 pointer-events-none">Loading map…</div>}
      <div className="absolute top-3 right-3 flex flex-col gap-2 z-[500]">
        {engine === "google" && (
          <button onClick={() => setMapType((m) => (m === "roadmap" ? "hybrid" : "roadmap"))} title={mapType === "roadmap" ? "Satellite view" : "Map view"}
            aria-label={mapType === "roadmap" ? "Switch to satellite view" : "Switch to map view"} className="size-10 grid place-items-center bg-white rounded-full shadow-md text-forest hover:bg-glacier">
            <Layers className="size-5" /></button>
        )}
        <button onClick={() => { const pts = routes.flatMap((r) => r.coords); if (!pts.length) return; const b = boundsOf(pts);
          if (gmap.current) gmap.current.fitBounds(b, 48); if (lmap.current) lmap.current.fitBounds([[b.south, b.west], [b.north, b.east]], { padding: [40, 40] }); }}
          title="Show all routes" aria-label="Show all routes" className="size-10 grid place-items-center bg-white rounded-full shadow-md text-forest hover:bg-glacier"><LocateFixed className="size-5" /></button>
        <button onClick={fullscreen} title="Full screen" aria-label="Full screen map" className="size-10 grid place-items-center bg-white rounded-full shadow-md text-forest hover:bg-glacier"><Maximize2 className="size-5" /></button>
      </div>
      {engine === "leaflet" && (
        <div className="absolute bottom-6 left-2 z-[500] bg-white/90 text-[10.5px] px-2 py-1 rounded shadow-sm text-forest/80 max-w-[70%]">
          OpenStreetMap map · Google Maps {status === "no_key" ? "is not configured" : "did not load"} on this server
        </div>
      )}
    </div>
  );
}
