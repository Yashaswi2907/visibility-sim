import { act, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import GeoMap from "../components/geo/GeoMap";
import { fogOpacity, segmentBounds, segmentStyle, visColor } from "../components/geo/mapLayers";
import { RealSegmentInspector, SourceTag, WeatherPanel } from "../components/geo/RealPanels";
import { useMapsStatus } from "../services/googleMaps";
import { usePlayback } from "../store";
import type { RealWeather, SimulationResult } from "../types/api";
import { result } from "./fixtures";

vi.mock("recharts", async (orig) => {
  const m = await orig<typeof import("recharts")>();
  return { ...m, ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div style={{ width: 300, height: 100 }}>{children}</div> };
});

function weather(): RealWeather {
  const times = ["2025-12-28T05:00", "2025-12-28T06:00"];
  return {
    provenance: {
      source: "Open-Meteo", endpoint: "https://archive-api.open-meteo.com/v1/archive", provider_api: "Historical Weather API", data_type: "Historical reanalysis/model (ERA5 / ECMWF IFS)",
      mode: "historical", retrieved_at: "2026-12-19T08:00:00+00:00", timezone: "Asia/Kolkata", utc_offset_s: 19800, first_time_local: times[0], last_time_local: times[1],
      grid_points: [{ lat: 28.646748, lon: 77.17218, elevation_m: 217 }], units: { temperature_2m: "°C", visibility: "unavailable" },
      available_variables: ["temperature_2m", "relative_humidity_2m"], missing_variables: ["visibility"], licence: "CC BY 4.0", cache: null,
    },
    times_local: times,
    hourly: { temperature_2m: [[7.1, 6.8]], relative_humidity_2m: [[99, 100]], dew_point_2m: [[6.9, 6.8]], wind_speed_10m: [[0.8, 0.5]], wind_direction_10m: [[290, 300]], precipitation: [[0, 0]], snowfall: [[0, 0]], visibility: [[null, null]] },
    current: null, current_units: null,
    assignment_method: "nearest Open-Meteo grid cell", start_time_local: times[0], times_local_sim: ["2025-12-28T05:00", "2025-12-28T05:10", "2025-12-28T05:20"],
  };
}

function realResult(): SimulationResult {
  const r = result();
  r.mode = "real";
  r.network.segments = r.network.segments.map((s, i) => ({
    ...s, road_type: "primary", road_class: "primary", road_name: i === 0 ? "Connaught Circus" : null, osm_id: 1000 + i, osm_url: `https://www.openstreetmap.org/way/${1000 + i}`,
    midpoint_latlon: [28.63 + i * 0.001, 77.21], latlon: [[28.63, 77.21], [28.631, 77.212]], elevation_m: null, grade: null, speed_source: "ASSUMED from road class",
    weather_grid_index: 0, weather_grid_distance_m: 4200,
  }));
  r.weather = weather();
  r.series_provenance = { temperature_c: "REAL DATA (Open-Meteo)", fog: "MODELLED" };
  return r;
}

describe("map layer helpers", () => {
  it("colours visibility bands and uses only result values", () => {
    expect(visColor(50)).toBe("#752e32");
    expect(visColor(6000)).toBe("#397bc4");
    const r = result();
    expect(segmentStyle(r, 0, 0, "risk").value).toBe(60);
    expect(segmentStyle(r, 1, 0, "predicted").value).toBe(55);
    expect(segmentStyle(r, 0, 1, "visibility").value).toBe(80);
    expect(fogOpacity(r, 0, 0)).toBeCloseTo(0.6);
  });
  it("computes bounds of lat/lon coordinates", () => {
    expect(segmentBounds([[28.6, 77.2], [28.7, 77.1]])).toEqual({ north: 28.7, south: 28.6, east: 77.2, west: 77.1 });
  });
});

describe("Google Maps failure handling", () => {
  it("shows an explicit error and no fake map when no key is configured", async () => {
    render(<GeoMap className="h-40" />);
    await waitFor(() => expect(screen.getByText(/Google Maps is not available/i)).toBeInTheDocument());
    expect(screen.getByText(/VITE_GOOGLE_MAPS_API_KEY/)).toBeInTheDocument();
    expect(useMapsStatus.getState().status).toBe("no_key");
    expect(useMapsStatus.getState().verifiedAt).toBeNull();
  });
});

describe("real-world panels", () => {
  it("labels data sources", () => {
    render(<><SourceTag kind="REAL DATA" /><SourceTag kind="MODELLED" /></>);
    expect(screen.getByText("REAL DATA")).toBeInTheDocument();
    expect(screen.getByText("MODELLED")).toBeInTheDocument();
  });
  it("weather panel flags historical data and missing variables", () => {
    render(<WeatherPanel data={weather()} />);
    expect(screen.getAllByText(/HISTORICAL/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/visibility/i).length).toBeGreaterThan(0);
  });
  it("inspector separates real road/weather from modelled values and marks missing as unavailable", () => {
    const r = realResult();
    act(() => { usePlayback.getState().setSteps(3); usePlayback.getState().select("S01", false); });
    render(<RealSegmentInspector result={r} />);
    expect(screen.getByText("Connaught Circus")).toBeInTheDocument();
    expect(screen.getByText("1000")).toBeInTheDocument();
    expect(screen.getByText("ASSUMED")).toBeInTheDocument();
    expect(screen.getByText("7.1 °C")).toBeInTheDocument();      // raw provider value for 05:00
    expect(screen.getByText("99 %")).toBeInTheDocument();
    expect(screen.getAllByText(/unavailable/i).length).toBeGreaterThan(0); // elevation / visibility missing
    expect(screen.getAllByText("MODELLED").length).toBeGreaterThan(0);
  });
});
