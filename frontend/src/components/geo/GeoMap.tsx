import { AlertTriangle, Layers, MapPinned, Palette } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { loadGoogleMaps, markMapsVerified, useMapsStatus, VS_MAP_STYLE, type MapsLibs } from "../../services/googleMaps";
import { usePlayback } from "../../store";
import type { OptReport, RegionDef, SimulationResult } from "../../types/api";
import { INTERVENTION_COLORS, INTERVENTION_SHORT } from "../../utils/risk";
import { fogOpacity, interventionsAt, LAYER_LABELS, SIMPLE_LAYER_LABELS, segmentBounds, segmentStyle, type LayerKey } from "./mapLayers";

export type DrawMode = "none" | "circle" | "rectangle" | "polygon";

export interface GeoMapProps {
  className?: string;
  focus?: { lat: number; lon: number; zoom?: number; nonce: number } | null;
  marker?: { lat: number; lon: number; label: string } | null;
  regionRing?: [number, number][] | null;
  draw?: { mode: DrawMode; radiusM: number; clearNonce: number; onChange: (r: RegionDef | null) => void };
  preview?: { segment_id: string; coords: [number, number][] }[] | null;
  result?: SimulationResult | null;
  optimization?: OptReport | null;
  showLayerControl?: boolean;
  /** User Portal wording: friendly layer names and a non-technical error message. */
  simple?: boolean;
  defaultLayers?: Partial<Record<LayerKey, boolean>>;
}

type Primary = "risk" | "predicted" | "visibility";

interface HtmlMarker extends google.maps.OverlayView { setPosition(lat: number, lon: number): void; setVisible(v: boolean): void; setHtml(h: string): void }

function makeHtmlMarkerClass(libs: MapsLibs) {
  return class extends libs.maps.OverlayView implements HtmlMarker {
    el: HTMLDivElement;
    pos: google.maps.LatLng;
    constructor(lat: number, lon: number, html: string, cls: string, onClick?: () => void) {
      super();
      this.pos = new libs.core.LatLng(lat, lon);
      this.el = document.createElement("div");
      this.el.className = cls;
      this.el.style.position = "absolute";
      this.el.innerHTML = html;
      if (onClick) this.el.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
    }
    onAdd() { this.getPanes()?.overlayMouseTarget.appendChild(this.el); }
    draw() {
      const p = this.getProjection()?.fromLatLngToDivPixel(this.pos);
      if (p) { this.el.style.left = `${p.x}px`; this.el.style.top = `${p.y}px`; }
    }
    onRemove() { this.el.remove(); }
    setPosition(lat: number, lon: number) { this.pos = new libs.core.LatLng(lat, lon); this.draw(); }
    setVisible(v: boolean) { this.el.style.display = v ? "" : "none"; }
    setHtml(h: string) { this.el.innerHTML = h; }
  };
}

const ll = (p: google.maps.LatLng): [number, number] => [p.lat(), p.lng()];

export default function GeoMap({ className = "", focus, marker, regionRing, draw, preview, result, optimization,
  showLayerControl = true, defaultLayers, simple = false }: GeoMapProps) {
  const div = useRef<HTMLDivElement>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const libsRef = useRef<MapsLibs | null>(null);
  const HtmlRef = useRef<ReturnType<typeof makeHtmlMarkerClass> | null>(null);
  const [ready, setReady] = useState(false);
  const { status, message } = useMapsStatus();
  const [styled, setStyled] = useState(false);   // real Google styling by default
  const [layers, setLayers] = useState<Record<LayerKey, boolean>>({
    roads: true, risk: true, predicted: false, fog: true, visibility: false, interventions: true, weather: true, region: true, ...defaultLayers,
  });
  const [layerOpen, setLayerOpen] = useState(false);
  const primary: Primary | "roads" = layers.predicted ? "predicted" : layers.visibility ? "visibility" : layers.risk ? "risk" : "roads";

  // ---------------------------------------------------------------- map instance
  useEffect(() => {
    let live = true;
    loadGoogleMaps().then((libs) => {
      if (!live || !div.current || mapRef.current) return;
      libsRef.current = libs;
      HtmlRef.current = makeHtmlMarkerClass(libs);
      const map = new libs.maps.Map(div.current, {
        center: { lat: 28.6139, lng: 77.209 }, zoom: 11, mapTypeId: "roadmap", styles: VS_MAP_STYLE,
        mapTypeControl: true, mapTypeControlOptions: { mapTypeIds: ["roadmap", "satellite", "hybrid", "terrain"] },
        fullscreenControl: true, streetViewControl: false, clickableIcons: false, gestureHandling: "greedy",
        scaleControl: true,
      });
      libs.core.event.addListenerOnce(map, "tilesloaded", () => markMapsVerified());
      mapRef.current = map;
      setReady(true);
    }).catch(() => undefined);
    return () => { live = false; };
  }, []);

  useEffect(() => { mapRef.current?.setOptions({ styles: styled ? VS_MAP_STYLE : null }); }, [styled, ready]);

  useEffect(() => {
    if (!ready || !focus || !mapRef.current) return;
    mapRef.current.panTo({ lat: focus.lat, lng: focus.lon });
    if (focus.zoom) mapRef.current.setZoom(focus.zoom);
  }, [focus, ready]);

  // ---------------------------------------------------------------- location marker
  useEffect(() => {
    if (!ready || !marker || !HtmlRef.current) return;
    const m = new HtmlRef.current(marker.lat, marker.lon,
      `<div style="transform:translate(-50%,-100%);display:flex;flex-direction:column;align-items:center;pointer-events:none">
        <div style="background:#0b1b2e;color:#eef7fb;font:500 11px 'IBM Plex Mono',monospace;padding:3px 6px;border-left:2px solid #c56d43;white-space:nowrap;max-width:220px;overflow:hidden;text-overflow:ellipsis">${escapeHtml(marker.label)}</div>
        <div style="width:2px;height:14px;background:#0b1b2e"></div><div style="width:9px;height:9px;border-radius:50%;background:#c56d43;border:2px solid #0b1b2e;margin-top:-2px"></div></div>`, "");
    m.setMap(mapRef.current);
    return () => m.setMap(null);
  }, [marker, ready]);

  // ---------------------------------------------------------------- selected region
  useEffect(() => {
    if (!ready || !regionRing || !layers.region || !libsRef.current) return;
    const poly = new libsRef.current.maps.Polygon({
      paths: regionRing.map(([lat, lng]) => ({ lat, lng })), strokeColor: "#c56d43", strokeWeight: 2, strokeOpacity: 0.9,
      fillColor: "#c56d43", fillOpacity: 0.05, clickable: false, map: mapRef.current, zIndex: 1,
    });
    return () => poly.setMap(null);
  }, [regionRing, ready, layers.region]);

  // ---------------------------------------------------------------- region drawing (core shapes, no drawing library)
  const drawMode = draw?.mode ?? "none";
  const drawRef = useRef(draw);
  drawRef.current = draw;
  useEffect(() => {
    if (!ready || !libsRef.current || !mapRef.current || drawMode === "none") return;
    const { maps, core } = libsRef.current;
    const map = mapRef.current;
    const shapes: { setMap: (m: google.maps.Map | null) => void }[] = [];
    const listeners: google.maps.MapsEventListener[] = [];
    const emit = (r: RegionDef | null) => drawRef.current?.onChange(r);
    map.setOptions({ draggableCursor: "crosshair" });
    if (drawMode === "circle") {
      let circle: google.maps.Circle | null = null;
      listeners.push(map.addListener("click", (e: google.maps.MapMouseEvent) => {
        if (!e.latLng) return;
        if (!circle) {
          circle = new maps.Circle({ center: e.latLng, radius: drawRef.current?.radiusM ?? 2000, editable: true, draggable: true,
            strokeColor: "#c56d43", strokeWeight: 2, fillColor: "#c56d43", fillOpacity: 0.08, map });
          shapes.push(circle);
          const upd = () => emit({ kind: "circle", center: ll(circle!.getCenter()!), radius_m: Math.round(circle!.getRadius()) });
          listeners.push(circle.addListener("center_changed", upd), circle.addListener("radius_changed", upd));
        } else circle.setCenter(e.latLng);
        emit({ kind: "circle", center: ll(circle.getCenter()!), radius_m: Math.round(circle.getRadius()) });
      }));
      (map as unknown as { __setRadius?: (r: number) => void }).__setRadius = (r: number) => circle?.setRadius(r);
    } else if (drawMode === "rectangle") {
      let anchor: google.maps.LatLng | null = null;
      let rect: google.maps.Rectangle | null = null;
      listeners.push(map.addListener("click", (e: google.maps.MapMouseEvent) => {
        if (!e.latLng) return;
        if (!anchor || rect) {
          rect?.setMap(null);
          rect = null;
          anchor = e.latLng;
          emit(null);
          return;
        }
        const b = new core.LatLngBounds();
        b.extend(anchor); b.extend(e.latLng);
        rect = new maps.Rectangle({ bounds: b, editable: true, draggable: true, strokeColor: "#c56d43", strokeWeight: 2,
          fillColor: "#c56d43", fillOpacity: 0.08, map });
        shapes.push(rect);
        const upd = () => { const bb = rect!.getBounds()!; const sw = bb.getSouthWest(), ne = bb.getNorthEast();
          emit({ kind: "rectangle", bbox: [sw.lat(), sw.lng(), ne.lat(), ne.lng()] }); };
        listeners.push(rect.addListener("bounds_changed", upd));
        upd();
      }));
    } else if (drawMode === "polygon") {
      const poly = new maps.Polygon({ paths: [], editable: true, strokeColor: "#c56d43", strokeWeight: 2, fillColor: "#c56d43",
        fillOpacity: 0.08, map });
      shapes.push(poly);
      const path = poly.getPath();
      const upd = () => {
        const pts = path.getArray().map(ll);
        emit(pts.length >= 3 ? { kind: "polygon", polygon: pts } : null);
      };
      listeners.push(map.addListener("click", (e: google.maps.MapMouseEvent) => { if (e.latLng) path.push(e.latLng); }),
        path.addListener("insert_at", upd), path.addListener("set_at", upd), path.addListener("remove_at", upd));
    }
    return () => {
      map.setOptions({ draggableCursor: null });
      listeners.forEach((l) => l.remove());
      shapes.forEach((s) => s.setMap(null));
    };
  }, [ready, drawMode, draw?.clearNonce]);

  useEffect(() => {
    const set = (mapRef.current as unknown as { __setRadius?: (r: number) => void } | null)?.__setRadius;
    if (drawMode === "circle" && set && draw) set(draw.radiusM);
  }, [draw?.radiusM, drawMode, draw]);

  // ---------------------------------------------------------------- road polylines (preview or results)
  const segs = useMemo(() => {
    if (result?.mode === "real") return result.network.segments.map((s) => ({ segment_id: s.segment_id, coords: s.latlon ?? [] }));
    return preview ?? [];
  }, [result, preview]);

  const lines = useRef(new Map<string, { main: google.maps.Polyline; fog: google.maps.Polyline; halo: google.maps.Polyline }>());
  useEffect(() => {
    if (!ready || !libsRef.current || !mapRef.current) return;
    const { maps, core } = libsRef.current;
    const map = mapRef.current;
    const created = new Map<string, { main: google.maps.Polyline; fog: google.maps.Polyline; halo: google.maps.Polyline }>();
    const clickable = drawMode === "none";
    segs.forEach((s) => {
      const path = s.coords.map(([lat, lng]) => ({ lat, lng }));
      const fog = new maps.Polyline({ path, strokeColor: "#f4f6f3", strokeOpacity: 0, strokeWeight: 18, clickable: false, zIndex: 2, map });
      const halo = new maps.Polyline({ path, strokeColor: "#0b1b2e", strokeOpacity: 0, strokeWeight: 11, clickable: false, zIndex: 3, map });
      const main = new maps.Polyline({ path, strokeColor: "#14283f", strokeOpacity: 0.9, strokeWeight: 4, clickable, zIndex: 4, map });
      if (clickable) main.addListener("click", () => usePlayback.getState().select(s.segment_id, true));
      created.set(s.segment_id, { main, fog, halo });
    });
    lines.current = created;
    if (segs.length) {
      const b = new core.LatLngBounds();
      segs.forEach((s) => s.coords.forEach(([lat, lng]) => b.extend({ lat, lng })));
      map.fitBounds(b, 40);
    }
    return () => { created.forEach((l) => { l.main.setMap(null); l.fog.setMap(null); l.halo.setMap(null); }); };
  }, [segs, ready, drawMode]);

  // per-frame styling from the simulation output
  useEffect(() => {
    if (!ready) return;
    let lastKey = "";
    const paint = () => {
      const { frame, selected } = usePlayback.getState();
      const key = `${Math.round(frame * 4)}|${selected}|${primary}|${layers.fog}|${layers.roads}|${result ? 1 : 0}`;
      if (key === lastKey) return;
      lastKey = key;
      const idx = new Map(result?.network.segments.map((s, i) => [s.segment_id, i]) ?? []);
      lines.current.forEach((l, id) => {
        const i = idx.get(id);
        const visible = layers.roads || (result && primary !== "roads");
        if (result && i !== undefined && primary !== "roads") {
          const st = segmentStyle(result, i, frame, primary);
          l.main.setOptions({ strokeColor: st.color, strokeOpacity: visible ? 0.95 : 0, strokeWeight: id === selected ? 7 : 5 });
          l.fog.setOptions({ strokeOpacity: layers.fog ? fogOpacity(result, i, frame) : 0 });
        } else {
          l.main.setOptions({ strokeColor: "#14283f", strokeOpacity: visible ? 0.85 : 0, strokeWeight: id === selected ? 6 : 3 });
          l.fog.setOptions({ strokeOpacity: 0 });
        }
        l.halo.setOptions({ strokeOpacity: id === selected ? 0.9 : 0 });
      });
    };
    paint();
    return usePlayback.subscribe(paint);
  }, [ready, result, primary, layers.fog, layers.roads, segs]);

  // focus the selected segment when another view asks for it
  useEffect(() => {
    if (!ready) return;
    let last = usePlayback.getState().focusNonce;
    return usePlayback.subscribe((s) => {
      if (s.focusNonce === last) return;
      last = s.focusNonce;
      const seg = segs.find((x) => x.segment_id === s.selected);
      if (seg && mapRef.current && seg.coords.length) {
        const b = segmentBounds(seg.coords);
        mapRef.current.fitBounds(b, 120);
        if ((mapRef.current.getZoom() ?? 0) > 17) mapRef.current.setZoom(17);
      }
    });
  }, [ready, segs]);

  // ---------------------------------------------------------------- intervention markers
  useEffect(() => {
    if (!ready || !HtmlRef.current || !result || result.mode !== "real" || !optimization?.assignments?.length || !layers.interventions) return;
    const H = HtmlRef.current;
    const ms: { m: HtmlMarker; seg: string; key: string }[] = [];
    const keys = Array.from(new Set(optimization.assignments.map((a) => a.intervention)));
    result.network.segments.forEach((s) => {
      if (!optimization.assignments.some((a) => a.segment_id === s.segment_id)) return;
      keys.forEach((k, j) => {
        const [lat, lon] = s.midpoint_latlon ?? s.latlon![0];
        const m = new H(lat, lon, `<div title="${INTERVENTION_SHORT[k] ?? k} on ${s.segment_id}" style="transform:translate(${-50 + (j - (keys.length - 1) / 2) * 110}%,-50%);background:#0b1b2e;color:${INTERVENTION_COLORS[k] ?? "#fff"};font:600 10px 'IBM Plex Mono',monospace;padding:2px 4px;border:1px solid ${INTERVENTION_COLORS[k] ?? "#fff"};cursor:pointer">${k === "signage" ? "▲ SIGN" : k === "patrol" ? "■ PATROL" : "◯ SPEED"}</div>`,
          "", () => usePlayback.getState().select(s.segment_id, true));
        m.setMap(mapRef.current);
        ms.push({ m, seg: s.segment_id, key: k });
      });
    });
    const paint = () => {
      const { frame } = usePlayback.getState();
      ms.forEach(({ m, seg, key }) => m.setVisible(interventionsAt(result, optimization, seg, frame).includes(key)));
    };
    paint();
    const unsub = usePlayback.subscribe(paint);
    return () => { unsub(); ms.forEach(({ m }) => m.setMap(null)); };
  }, [ready, result, optimization, layers.interventions]);

  // ---------------------------------------------------------------- weather grid markers (REAL provider values)
  useEffect(() => {
    if (!ready || !HtmlRef.current || !result?.weather || !layers.weather) return;
    const w = result.weather;
    const H = HtmlRef.current;
    const ms = w.provenance.grid_points.map((g) => {
      const m = new H(g.lat, g.lon, "", "");
      m.setMap(mapRef.current);
      return m;
    });
    const paint = () => {
      const k = Math.min(w.times_local_sim.length - 1, Math.floor(usePlayback.getState().frame));
      const hourKey = w.times_local_sim[k].slice(0, 13) + ":00";
      const h = w.times_local.indexOf(hourKey);
      ms.forEach((m, gi) => {
        const v = (name: string) => (h >= 0 ? w.hourly[name]?.[gi]?.[h] : null);
        const f = (x: number | null | undefined, d = 1) => (x === null || x === undefined ? "n/a" : x.toFixed(d));
        m.setHtml(`<div style="transform:translate(-50%,-50%);background:rgba(17,26,23,.88);color:#eef7fb;font:10.5px 'IBM Plex Mono',monospace;padding:4px 6px;border:1px solid #0fb8a9;white-space:nowrap;pointer-events:none">
          <div style="color:#7fe3f0;font-size:9px;letter-spacing:.1em">${simple ? `WEATHER · ${hourKey.slice(11)}` : `REAL · OPEN-METEO CELL ${gi + 1} · ${hourKey.slice(11)}`}</div>
          ${f(v("temperature_2m"))}°C · RH ${f(v("relative_humidity_2m"), 0)}% · Td ${f(v("dew_point_2m"))}°C<br/>wind ${f(v("wind_speed_10m"))} m/s @ ${f(v("wind_direction_10m"), 0)}°</div>`);
      });
    };
    paint();
    const unsub = usePlayback.subscribe(paint);
    return () => { unsub(); ms.forEach((m) => m.setMap(null)); };
  }, [ready, result, layers.weather]);

  // ---------------------------------------------------------------- render
  if ((status === "no_key" || status === "auth_failed" || status === "load_failed") && simple) {
    return (
      <div className={`relative bg-forest text-ivory grid place-items-center p-8 ${className}`} role="alert">
        <div className="max-w-sm text-center">
          <AlertTriangle className="size-6 text-burnt mx-auto" />
          <div className="font-display text-xl mt-3">The map can't be shown right now</div>
          <p className="text-sm text-ivory/70 mt-2">Your road results still work. Use the 3D view and the road list instead.</p>
          <p className="text-[11px] text-ivory/45 mt-3">{status === "no_key" ? "Google Maps is not set up on this server." : "Google Maps did not load."}</p>
        </div>
      </div>
    );
  }
  if (status === "no_key" || status === "auth_failed" || status === "load_failed") {
    return (
      <div className={`relative bg-forest text-ivory grid place-items-center p-8 ${className}`} role="alert">
        <div className="max-w-md text-center">
          <AlertTriangle className="size-6 text-burnt mx-auto" />
          <div className="font-display text-2xl mt-3">Google Maps is not available</div>
          <p className="text-sm text-ivory/70 mt-2">
            {status === "no_key" ? "No Google Maps key is configured (VITE_GOOGLE_MAPS_API_KEY). " : message}
            {" "}No substitute map is drawn. Real-world simulations still run and can be viewed in the 3D digital twin and the tables.
          </p>
          <p className="text-xs text-ivory/50 mt-3">Setup: docs/google_maps_setup.md (free Maps Demo Key, no billing).</p>
        </div>
      </div>
    );
  }
  return (
    <div className={`relative ${className}`} data-testid="geo-map">
      <div ref={div} className="absolute inset-0" />
      {status !== "ready" && <div className="absolute inset-0 grid place-items-center bg-[#dbe9ef] font-mono text-sm text-forest/70 pointer-events-none">loading Google Maps…</div>}
      {status === "ready" && (
        <div className="absolute bottom-7 left-2 bg-paper/90 text-[10px] font-mono px-1.5 py-0.5 rounded-[2px] text-ink/80 pointer-events-auto">
          Roads © <a className="underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors (ODbL)
          {result?.weather && <> · <a className="underline" href="https://open-meteo.com/" target="_blank" rel="noreferrer">Weather data by Open-Meteo.com</a></>}
        </div>
      )}
      {showLayerControl && status === "ready" && (
        <div className="absolute top-14 left-2 flex flex-col items-start gap-1">
          <button onClick={() => setLayerOpen((o) => !o)} className="size-9 grid place-items-center bg-forest text-ivory rounded-[3px]" title="Map layers" aria-label="Map layers" aria-expanded={layerOpen}><Layers className="size-4" /></button>
          <button onClick={() => setStyled((s) => !s)} className="size-9 grid place-items-center bg-forest text-ivory rounded-[3px]" title={styled ? "Standard Google styling" : "VisibilitySim styling"} aria-label="Toggle map styling"><Palette className="size-4" /></button>
          {layerOpen && (
            <div className="bg-forest/95 text-ivory p-3 rounded-[3px] text-xs space-y-1.5 w-52" role="group" aria-label="Layer toggles">
              {((simple ? Object.keys(SIMPLE_LAYER_LABELS) : Object.keys(LAYER_LABELS)) as LayerKey[]).map((k) => (
                <label key={k} className="flex items-center gap-2">
                  <input type="checkbox" checked={layers[k]} onChange={(e) => setLayers((l) => {
                    const n = { ...l, [k]: e.target.checked };
                    if (e.target.checked && (k === "risk" || k === "predicted" || k === "visibility"))
                      (["risk", "predicted", "visibility"] as LayerKey[]).forEach((o) => { if (o !== k) n[o] = false; });
                    return n;
                  })} />
                  {simple ? SIMPLE_LAYER_LABELS[k] : LAYER_LABELS[k]}
                </label>
              ))}
              <p className="text-[10px] text-ivory/50 pt-1">{simple ? "Road colours show one of the first three at a time." : "Risk, predicted risk and visibility colour the roads; one at a time."}</p>
            </div>
          )}
        </div>
      )}
      {drawMode !== "none" && status === "ready" && (
        <div className="absolute top-2 left-1/2 -translate-x-1/2 bg-forest text-ivory text-xs font-mono px-3 py-1.5 rounded-[3px] flex items-center gap-2">
          <MapPinned className="size-3.5 text-burnt" />
          {drawMode === "circle" ? (simple ? "Click the map to choose the place to check." : "Click the map to place the circle centre; drag to adjust.") : drawMode === "rectangle" ? "Click two opposite corners." : "Click to add vertices (3+); drag points to edit."}
        </div>
      )}
    </div>
  );
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}
