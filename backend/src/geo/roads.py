"""Turn OpenStreetMap ways (Overpass `out body geom`) into a road-segment graph.

* Ways are clipped to the selected region (vertices outside are dropped, keeping one vertex
  beyond the boundary so a road leaving the area is not cut short of it).
* Ways are split at intersections: a vertex shared by two or more ways (or visited twice by the
  same way) becomes a graph node. Shared vertices are matched by OSM node id when the response
  contains `nodes`, otherwise by identical coordinates (OSM stores shared nodes once, so their
  coordinates are bit-identical in the response).
* Segment IDs are `W<way id>-<piece index>`: stable for unchanged OSM data.
* Lengths are geodesic (haversine). Missing tags stay `None`; nothing is invented.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

import networkx as nx

from .geodesy import bearing_deg, haversine_m, polyline_length_m
from .regions import Region

ROAD_DATA_SOURCE = "OpenStreetMap contributors (ODbL), retrieved via the Overpass API"
_MPH = 1.609344


def parse_maxspeed(v: str | None) -> float | None:
    """'50' → 50, '30 mph' → 48.3, 'IN:urban' / 'signals' / 'none' → None (not a numeric limit)."""
    if not v:
        return None
    m = re.match(r"^\s*(\d+(?:\.\d+)?)\s*(mph|km/h|kmh|kph)?\s*$", v.split(";")[0])
    if not m:
        return None
    val = float(m.group(1))
    return round(val * _MPH, 1) if m.group(2) == "mph" else val


def _yes(v: str | None) -> bool | None:
    if v is None:
        return None
    return v not in {"no", "0", "false"}


@dataclass
class RoadSegmentGeo:
    segment_id: str
    osm_id: int
    piece: int
    coords: list[tuple[float, float]]       # [(lat, lon), ...]
    start_node: str
    end_node: str
    length_m: float
    tags: dict
    attrs: dict = field(default_factory=dict)

    @property
    def midpoint(self) -> tuple[float, float]:
        # point at half the geodesic length
        half, acc = self.length_m / 2, 0.0
        for a, b in zip(self.coords[:-1], self.coords[1:]):
            d = float(haversine_m(a[0], a[1], b[0], b[1]))
            if acc + d >= half and d > 0:
                t = (half - acc) / d
                return (a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]))
            acc += d
        return self.coords[len(self.coords) // 2]


@dataclass
class RoadGraphGeo:
    segments: list[RoadSegmentGeo]
    nodes: dict[str, tuple[float, float]]
    graph: nx.MultiGraph
    stats: dict

    def to_dict(self) -> dict:
        return {
            "source": ROAD_DATA_SOURCE,
            "stats": self.stats,
            "nodes": [{"id": k, "lat": v[0], "lon": v[1], "degree": int(self.graph.degree(k))} for k, v in self.nodes.items()],
            "segments": [{
                "segment_id": s.segment_id, "osm_id": s.osm_id, "start_node": s.start_node, "end_node": s.end_node,
                "length_m": round(s.length_m, 2), "coords": [[round(a, 7), round(b, 7)] for a, b in s.coords],
                "midpoint": [round(s.midpoint[0], 7), round(s.midpoint[1], 7)], **s.attrs,
            } for s in self.segments],
        }


def _attrs(tags: dict) -> dict:
    ms_raw = tags.get("maxspeed")
    lanes = tags.get("lanes")
    return {
        "road_name": tags.get("name"),
        "road_ref": tags.get("ref"),
        "road_class": tags.get("highway"),
        "maxspeed_kmh": parse_maxspeed(ms_raw),
        "maxspeed_raw": ms_raw,
        "surface": tags.get("surface"),
        "bridge": _yes(tags.get("bridge")),
        "tunnel": _yes(tags.get("tunnel")),
        "oneway": _yes(tags.get("oneway")) if tags.get("oneway") != "-1" else True,
        "lanes": int(lanes) if lanes and lanes.isdigit() else None,
        "lit": _yes(tags.get("lit")),
        "junction": tags.get("junction"),
    }


def build_road_graph(elements: list[dict], region: Region, max_segments: int = 600,
                     min_length_m: float = 1.0) -> RoadGraphGeo:
    ways = [e for e in elements if e.get("type") == "way" and len(e.get("geometry") or []) >= 2]
    if not ways:
        raise ValueError("no roads of the selected classes were found in this region")

    def vkey(way: dict, k: int) -> str:
        nodes = way.get("nodes")
        if nodes and len(nodes) == len(way["geometry"]):
            return f"n{nodes[k]}"
        g = way["geometry"][k]
        return f"c{g['lat']:.7f},{g['lon']:.7f}"

    # 1. clip each way to the region → runs of (key, lat, lon)
    runs: list[tuple[dict, list[tuple[str, float, float]]]] = []
    for w in ways:
        geom = w["geometry"]
        inside = [region.contains(g["lat"], g["lon"]) for g in geom]
        keep = [inside[k] or (k > 0 and inside[k - 1]) or (k + 1 < len(geom) and inside[k + 1]) for k in range(len(geom))]
        cur: list[tuple[str, float, float]] = []
        for k, g in enumerate(geom):
            if keep[k]:
                cur.append((vkey(w, k), float(g["lat"]), float(g["lon"])))
            elif cur:
                if len(cur) >= 2:
                    runs.append((w, cur))
                cur = []
        if len(cur) >= 2:
            runs.append((w, cur))
    if not runs:
        raise ValueError("no road geometry lies inside the selected region")

    # 2. intersection detection
    count: dict[str, int] = {}
    for _, run in runs:
        for k, (key, _, _) in enumerate(run):
            count[key] = count.get(key, 0) + 1
    ends = {run[0][0] for _, run in runs} | {run[-1][0] for _, run in runs}
    split_at = {k for k, c in count.items() if c >= 2} | ends

    # 3. split into segments
    segments: list[RoadSegmentGeo] = []
    nodes: dict[str, tuple[float, float]] = {}
    piece_counter: dict[int, int] = {}
    dropped_short = 0
    for w, run in runs:
        start = 0
        for k in range(1, len(run)):
            if run[k][0] in split_at or k == len(run) - 1:
                part = run[start:k + 1]
                coords = [(p[1], p[2]) for p in part]
                L = polyline_length_m(coords)
                piece = piece_counter.get(w["id"], 0)
                piece_counter[w["id"]] = piece + 1
                if L >= min_length_m:
                    a, b = part[0], part[-1]
                    nodes[a[0]] = (a[1], a[2])
                    nodes[b[0]] = (b[1], b[2])
                    segments.append(RoadSegmentGeo(f"W{w['id']}-{piece}", int(w["id"]), piece, coords, a[0], b[0], L,
                                                   w.get("tags", {}), _attrs(w.get("tags", {}))))
                else:
                    dropped_short += 1
                start = k
    if not segments:
        raise ValueError("all road pieces in this region are shorter than 1 m")
    if len(segments) > max_segments:
        raise ValueError(f"this region contains {len(segments)} road segments (limit {max_segments}). "
                         "Select a smaller region or fewer road classes (e.g. drop residential roads).")

    G = nx.MultiGraph()
    for n, (la, lo) in nodes.items():
        G.add_node(n, lat=la, lon=lo)
    for s in segments:
        G.add_edge(s.start_node, s.end_node, key=s.segment_id, length_m=s.length_m)
        a, b = s.coords[0], s.coords[-1]
        chord = float(haversine_m(a[0], a[1], b[0], b[1]))
        s.attrs["sinuosity_curvature"] = round(max(0.0, 1.0 - chord / s.length_m), 4) if s.length_m > 0 else 0.0
        s.attrs["bearing_deg"] = round(bearing_deg(a[0], a[1], b[0], b[1]), 1)
    comps = sorted((len(c) for c in nx.connected_components(G)), reverse=True)
    stats = {
        "ways": len(ways), "segments": len(segments), "nodes": G.number_of_nodes(),
        "intersections": sum(1 for n in G.nodes if G.degree(n) >= 3),
        "total_length_km": round(sum(s.length_m for s in segments) / 1000, 3),
        "connected_components": len(comps), "largest_component_nodes": comps[0] if comps else 0,
        "dropped_short_pieces": dropped_short,
        "classes": sorted({s.attrs["road_class"] for s in segments if s.attrs["road_class"]}),
        "named_segments": sum(1 for s in segments if s.attrs["road_name"]),
        "with_maxspeed": sum(1 for s in segments if s.attrs["maxspeed_kmh"] is not None),
        "with_surface": sum(1 for s in segments if s.attrs["surface"]),
        "node_matching": "osm node id" if any(k.startswith("n") for k in nodes) else "identical coordinates",
    }
    return RoadGraphGeo(segments, nodes, G, stats)


def segment_neighbors(rg: RoadGraphGeo) -> list[list[int]]:
    """Segments are neighbours when they share an end node."""
    by_node: dict[str, list[int]] = {}
    for i, s in enumerate(rg.segments):
        by_node.setdefault(s.start_node, []).append(i)
        by_node.setdefault(s.end_node, []).append(i)
    return [sorted({j for n in (s.start_node, s.end_node) for j in by_node[n] if j != i}) for i, s in enumerate(rg.segments)]
