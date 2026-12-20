"""Parse Open-Meteo responses into a provenance-carrying dataset and assign it to road segments.

Open-Meteo returns values for model grid cells (it snaps the requested coordinate to the
nearest cell and reports that cell's latitude, longitude and elevation). We never pretend a
road has its own sensor: each segment is assigned the nearest returned grid cell, and when
every segment falls in the same cell they all share the same values.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

import numpy as np

from .geodesy import haversine_m

DATA_TYPES = {
    "forecast": "NUMERICAL WEATHER FORECAST (provider model output, not an observation)",
    "current": "CURRENT CONDITIONS FROM THE PROVIDER'S MODEL (15-minute analysis, not a station observation)",
    "historical": "HISTORICAL REANALYSIS (ERA5 / ERA5-Land via Open-Meteo, not a roadside observation)",
}

LICENCE = "Weather data by Open-Meteo.com, CC BY 4.0"


@dataclass
class GridPoint:
    lat: float
    lon: float
    elevation_m: float | None
    requested: list[tuple[float, float]] = field(default_factory=list)


@dataclass
class WeatherDataset:
    mode: str
    source: str
    endpoint: str
    retrieved_at: str
    timezone: str
    utc_offset_s: int
    times_local: list[str]
    times_utc: list[datetime]
    grid: list[GridPoint]
    hourly: dict[str, np.ndarray]           # var -> (n_grid, T) float with NaN for missing
    units: dict[str, str]
    current: list[dict] | None = None
    current_units: dict | None = None
    cache: dict | None = None

    @property
    def available(self) -> list[str]:
        return [k for k, v in self.hourly.items() if np.isfinite(v).any()]

    @property
    def missing(self) -> list[str]:
        return [k for k, v in self.hourly.items() if not np.isfinite(v).any()]

    def provenance(self) -> dict:
        return {
            "source": "Open-Meteo", "endpoint": self.endpoint, "provider_api": self.source,
            "data_type": DATA_TYPES.get(self.mode, self.mode), "mode": self.mode,
            "retrieved_at": self.retrieved_at, "timezone": self.timezone, "utc_offset_s": self.utc_offset_s,
            "first_time_local": self.times_local[0] if self.times_local else None,
            "last_time_local": self.times_local[-1] if self.times_local else None,
            "grid_points": [{"lat": g.lat, "lon": g.lon, "elevation_m": g.elevation_m} for g in self.grid],
            "units": self.units, "available_variables": self.available, "missing_variables": self.missing,
            "licence": LICENCE, "cache": self.cache,
        }

    def to_dict(self) -> dict:
        def clean(a):
            return [[None if not np.isfinite(x) else round(float(x), 3) for x in row] for row in a]
        return {"provenance": self.provenance(), "times_local": self.times_local,
                "hourly": {k: clean(v) for k, v in self.hourly.items()},
                "current": self.current, "current_units": self.current_units}


def parse_openmeteo(payload: dict, requested: list[tuple[float, float]]) -> WeatherDataset:
    locs = payload["locations"]
    if not locs:
        raise ValueError("Open-Meteo returned no locations")
    grid: list[GridPoint] = []
    loc_to_grid: list[int] = []
    for k, loc in enumerate(locs):
        key = (round(loc["latitude"], 5), round(loc["longitude"], 5))
        idx = next((i for i, g in enumerate(grid) if (round(g.lat, 5), round(g.lon, 5)) == key), None)
        if idx is None:
            grid.append(GridPoint(loc["latitude"], loc["longitude"], loc.get("elevation")))
            idx = len(grid) - 1
        if k < len(requested):
            grid[idx].requested.append(requested[k])
        loc_to_grid.append(idx)
    first = locs[0]
    hourly: dict[str, np.ndarray] = {}
    units = {k: v for k, v in (first.get("hourly_units") or {}).items() if k != "time"}
    times_local = list((first.get("hourly") or {}).get("time", []))
    off = int(first.get("utc_offset_seconds", 0))
    times_utc = [datetime.fromisoformat(t).replace(tzinfo=timezone.utc) - timedelta(seconds=off) for t in times_local]
    for var in units:
        arr = np.full((len(grid), len(times_local)), np.nan)
        for k, loc in enumerate(locs):
            vals = (loc.get("hourly") or {}).get(var)
            if vals is None:
                continue
            arr[loc_to_grid[k]] = [np.nan if v is None else float(v) for v in vals]
        hourly[var] = arr
        if units.get(var) in {"undefined", None}:
            units[var] = "unavailable"
    current = None
    if first.get("current"):
        current = [{**{k: v for k, v in loc["current"].items()}, "grid_index": loc_to_grid[k]} for k, loc in enumerate(locs)
                   if loc.get("current")]
        # deduplicate cells
        seen, cur = set(), []
        for c in current:
            if c["grid_index"] not in seen:
                seen.add(c["grid_index"])
                cur.append(c)
        current = cur
    return WeatherDataset(payload["mode"], payload["source"], payload["endpoint"], payload["retrieved_at"],
                          first.get("timezone", "GMT"), off, times_local, times_utc, grid, hourly, units, current,
                          first.get("current_units"), payload.get("_cache"))


def sample_points(center: tuple[float, float], extent_m: float, bounds: tuple[float, float, float, float]) -> list[tuple[float, float]]:
    """Centre, plus quadrant centres when the region is wider than a typical forecast grid cell (~9 km)."""
    pts = [center]
    if extent_m > 6000:
        s, w, n, e = bounds
        for fy in (0.25, 0.75):
            for fx in (0.25, 0.75):
                pts.append((s + fy * (n - s), w + fx * (e - w)))
    return pts


def assign_segments(midpoints: list[tuple[float, float]], ds: WeatherDataset) -> tuple[list[int], list[float], str]:
    g = np.array([[p.lat, p.lon] for p in ds.grid])
    idx, dist = [], []
    for lat, lon in midpoints:
        d = haversine_m(lat, lon, g[:, 0], g[:, 1])
        k = int(np.argmin(d))
        idx.append(k)
        dist.append(float(d[k]))
    method = ("single provider grid cell: every segment uses the same values" if len(ds.grid) == 1 or len(set(idx)) == 1
              else f"nearest provider grid cell ({len(set(idx))} cells used); no spatial interpolation")
    return idx, dist, method
