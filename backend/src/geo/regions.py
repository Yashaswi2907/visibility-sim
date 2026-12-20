"""Geographic region selection: validation, area, Overpass filters and membership tests."""
from __future__ import annotations

import hashlib
import json
import math
import os
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .geodesy import LocalFrame, haversine_m, point_in_polygon, polygon_area_m2, polygon_self_intersects

MAX_REGION_KM2 = float(os.getenv("VISIM_MAX_REGION_KM2", "320"))  # a 10 km-radius circle is 314 km²

ROAD_CLASSES = ["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential",
                "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"]
DEFAULT_CLASSES = ["motorway", "trunk", "primary", "secondary", "tertiary",
                   "motorway_link", "trunk_link", "primary_link"]


class Region(BaseModel):
    """kind=circle: center+radius_m; rectangle: bbox=[south, west, north, east]; polygon: [[lat, lon], ...]."""
    model_config = ConfigDict(extra="forbid")
    kind: Literal["circle", "rectangle", "polygon"]
    center: tuple[float, float] | None = None
    radius_m: float | None = Field(None, gt=50, le=15_000)
    bbox: tuple[float, float, float, float] | None = None
    polygon: list[tuple[float, float]] | None = Field(None, min_length=3, max_length=200)
    label: str | None = Field(None, max_length=200)

    @model_validator(mode="after")
    def _check(self) -> "Region":
        def ok(lat, lon):
            if not (-85 <= lat <= 85 and -180 <= lon <= 180):
                raise ValueError("coordinates out of range (lat ±85, lon ±180)")
        if self.kind == "circle":
            if self.center is None or self.radius_m is None:
                raise ValueError("circle needs center and radius_m")
            ok(*self.center)
        elif self.kind == "rectangle":
            if self.bbox is None:
                raise ValueError("rectangle needs bbox [south, west, north, east]")
            s, w, n, e = self.bbox
            ok(s, w), ok(n, e)
            if not (s < n and w < e):
                raise ValueError("bbox must satisfy south < north and west < east")
        else:
            if not self.polygon:
                raise ValueError("polygon needs at least 3 vertices")
            for p in self.polygon:
                ok(*p)
            if polygon_self_intersects(list(self.polygon)):
                raise ValueError("polygon edges must not cross each other")
        if self.area_km2 > MAX_REGION_KM2:
            raise ValueError(f"region is {self.area_km2:.0f} km²; the maximum is {MAX_REGION_KM2:.0f} km². "
                             "Choose a smaller area.")
        if self.area_km2 < 0.01:
            raise ValueError("region is too small (< 0.01 km²)")
        return self

    # ------------------------------------------------------------------ geometry
    @property
    def ring(self) -> list[tuple[float, float]]:
        if self.kind == "polygon":
            return list(self.polygon or [])
        if self.kind == "rectangle":
            s, w, n, e = self.bbox  # type: ignore[misc]
            return [(s, w), (s, e), (n, e), (n, w)]
        lat, lon = self.center  # type: ignore[misc]
        f = LocalFrame(lat, lon)
        out = []
        for k in range(48):
            a = 2 * math.pi * k / 48
            la, lo = f.to_latlon(self.radius_m * math.sin(a), self.radius_m * math.cos(a))  # type: ignore[operator]
            out.append((float(la), float(lo)))
        return out

    @property
    def area_km2(self) -> float:
        if self.kind == "circle":
            return math.pi * (self.radius_m or 0) ** 2 / 1e6
        return polygon_area_m2(self.ring) / 1e6

    @property
    def centroid(self) -> tuple[float, float]:
        if self.kind == "circle":
            return self.center  # type: ignore[return-value]
        r = self.ring
        return (sum(p[0] for p in r) / len(r), sum(p[1] for p in r) / len(r))

    @property
    def bounds(self) -> tuple[float, float, float, float]:
        r = self.ring
        return (min(p[0] for p in r), min(p[1] for p in r), max(p[0] for p in r), max(p[1] for p in r))

    @property
    def extent_m(self) -> float:
        s, w, n, e = self.bounds
        return float(max(haversine_m(s, w, n, w), haversine_m(s, w, s, e)))

    def contains(self, lat: float, lon: float) -> bool:
        if self.kind == "circle":
            return float(haversine_m(self.center[0], self.center[1], lat, lon)) <= self.radius_m  # type: ignore[index,operator]
        if self.kind == "rectangle":
            s, w, n, e = self.bbox  # type: ignore[misc]
            return s <= lat <= n and w <= lon <= e
        return point_in_polygon(lat, lon, list(self.polygon or []))

    def overpass_filter(self) -> str:
        if self.kind == "circle":
            return f"(around:{self.radius_m:.0f},{self.center[0]:.6f},{self.center[1]:.6f})"  # type: ignore[index]
        if self.kind == "rectangle":
            s, w, n, e = self.bbox  # type: ignore[misc]
            return f"({s:.6f},{w:.6f},{n:.6f},{e:.6f})"
        return '(poly:"' + " ".join(f"{a:.6f} {b:.6f}" for a, b in self.polygon or []) + '")'

    @property
    def region_id(self) -> str:
        canon = self.model_dump(exclude={"label"}, mode="json")
        canon = json.loads(json.dumps(canon), parse_float=lambda x: round(float(x), 6))
        return "reg_" + hashlib.sha256(json.dumps(canon, sort_keys=True).encode()).hexdigest()[:16]

    def summary(self) -> dict:
        s, w, n, e = self.bounds
        c = self.centroid
        return {"region_id": self.region_id, "kind": self.kind, "label": self.label, "area_km2": round(self.area_km2, 3),
                "centroid": [round(c[0], 6), round(c[1], 6)], "bounds": [s, w, n, e],
                "extent_m": round(self.extent_m, 1), "ring": [[round(a, 6), round(b, 6)] for a, b in self.ring],
                "max_area_km2": MAX_REGION_KM2, "definition": self.model_dump(mode="json")}


def overpass_query(region: Region, classes: list[str]) -> str:
    bad = [c for c in classes if c not in ROAD_CLASSES]
    if bad or not classes:
        raise ValueError(f"unsupported road classes: {bad or 'none selected'}")
    pattern = "|".join(sorted(set(classes)))
    return f'[out:json][timeout:60];way["highway"~"^({pattern})$"]{region.overpass_filter()};out body geom;'
