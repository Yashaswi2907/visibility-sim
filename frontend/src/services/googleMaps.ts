/**
 * Google Maps JavaScript API loader (official @googlemaps/js-api-loader).
 *
 * The key comes only from VITE_GOOGLE_MAPS_API_KEY (a Maps Demo Key works: it supports map
 * rendering, satellite/terrain, JSON styling, markers, events and shapes at no cost). Nothing is
 * hard-coded. Status is set to "ready" only after a real map instance has rendered tiles, and
 * Google's documented `gm_authFailure` hook flips it to "auth_failed" — the UI never shows a fake map.
 */
import { importLibrary, setOptions } from "@googlemaps/js-api-loader";
import { create } from "zustand";

export type MapsStatus = "idle" | "loading" | "ready" | "no_key" | "auth_failed" | "load_failed";

interface MapsState { status: MapsStatus; message: string | null; verifiedAt: string | null }
export const useMapsStatus = create<MapsState>(() => ({ status: "idle", message: null, verifiedAt: null }));

export const MAPS_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() ?? "";

export interface MapsLibs {
  maps: google.maps.MapsLibrary;
  core: google.maps.CoreLibrary;
}

let pending: Promise<MapsLibs> | null = null;

export function loadGoogleMaps(): Promise<MapsLibs> {
  if (pending) return pending;
  if (!MAPS_KEY) {
    useMapsStatus.setState({ status: "no_key", message: "VITE_GOOGLE_MAPS_API_KEY is not set" });
    return (pending = Promise.reject(new Error("Google Maps key not configured (VITE_GOOGLE_MAPS_API_KEY).")));
  }
  useMapsStatus.setState({ status: "loading", message: null });
  (window as unknown as { gm_authFailure: () => void }).gm_authFailure = () => {
    useMapsStatus.setState({
      status: "auth_failed",
      message: "Google rejected the API key (invalid key, Maps JavaScript API not enabled, referrer not allowed, or the Demo Key's daily limit was reached).",
    });
  };
  setOptions({ key: MAPS_KEY, v: "weekly" });
  pending = Promise.all([importLibrary("maps"), importLibrary("core"), importLibrary("marker")])
    .then(([maps, core]) => ({ maps, core }))
    .catch((e: unknown) => {
      useMapsStatus.setState({ status: "load_failed", message: e instanceof Error ? e.message : String(e) });
      pending = null;
      throw e;
    });
  return pending;
}

/** Called by a map instance once Google reports tiles have loaded: the only "ready" signal we trust. */
export function markMapsVerified() {
  const s = useMapsStatus.getState();
  if (s.status !== "auth_failed") useMapsStatus.setState({ status: "ready", message: null, verifiedAt: new Date().toISOString() });
}

/** Subtle VisibilitySim styling: geography stays recognisable, clutter (POIs, transit) is reduced. */
export const VS_MAP_STYLE: google.maps.MapTypeStyle[] = [
  { elementType: "geometry", stylers: [{ color: "#eceee8" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#3c4541" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#f7f5ef" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "poi.park", elementType: "geometry", stylers: [{ visibility: "on" }, { color: "#d7e3da" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#ffffff" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#eef7fb" }] },
  { featureType: "road.highway", elementType: "geometry.stroke", stylers: [{ color: "#c9c4b4" }] },
  { featureType: "road", elementType: "labels.icon", stylers: [{ visibility: "off" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#b9cdd1" }] },
  { featureType: "landscape.natural.terrain", elementType: "geometry", stylers: [{ color: "#dfe4dc" }] },
  { featureType: "administrative", elementType: "geometry.stroke", stylers: [{ color: "#a9a89d" }] },
];
