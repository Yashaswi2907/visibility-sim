"""Procedural, seeded road-network generation.

G = (V, E): V are junctions, E are road segments. Simulation state lives on the
segments, so we also build the segment-adjacency structure (two segments are
neighbours when they share a junction) used by the fog solver.

The returned `RoadNetwork.to_dict()` is exactly what the 3D frontend renders:
every polyline in the scene is one edge of this graph.
"""
from __future__ import annotations

from dataclasses import dataclass

import networkx as nx
import numpy as np
from scipy.spatial import Delaunay

ROAD_SPEEDS_KMH = {"high": 100, "medium": 70, "low": 50}


@dataclass
class RoadNetwork:
    graph: nx.Graph
    segment_ids: list[str]
    edges: list[tuple[int, int]]
    midpoints: np.ndarray        # (n, 2) metres
    lengths_m: np.ndarray        # (n,)
    elevation_m: np.ndarray      # (n,)
    curvature: np.ndarray        # (n,) 0..1
    grade: np.ndarray            # (n,) |dz| / length
    wetness_base: np.ndarray     # (n,) 0..1
    road_type: list[str]
    speed_category: list[str]
    polylines: list[np.ndarray]  # each (k, 3): x, y, z
    neighbors: list[list[int]]
    bbox: tuple[float, float, float, float]

    @property
    def n(self) -> int:
        return len(self.segment_ids)

    def to_dict(self) -> dict:
        nodes = [
            {"id": int(v), "x": float(d["x"]), "y": float(d["y"]), "z": float(d["z"])}
            for v, d in self.graph.nodes(data=True)
        ]
        segs = []
        for i, sid in enumerate(self.segment_ids):
            u, v = self.edges[i]
            segs.append({
                "segment_id": sid,
                "from_node": int(u),
                "to_node": int(v),
                "length_m": round(float(self.lengths_m[i]), 2),
                "elevation_m": round(float(self.elevation_m[i]), 2),
                "curvature": round(float(self.curvature[i]), 4),
                "grade": round(float(self.grade[i]), 4),
                "road_type": self.road_type[i],
                "speed_category": self.speed_category[i],
                "speed_kmh": ROAD_SPEEDS_KMH[self.speed_category[i]],
                "wetness": round(float(self.wetness_base[i]), 4),
                "midpoint": [round(float(self.midpoints[i, 0]), 2), round(float(self.midpoints[i, 1]), 2)],
                "polyline": [[round(float(c), 2) for c in p] for p in self.polylines[i]],
                "adjacent_segments": [self.segment_ids[j] for j in self.neighbors[i]],
            })
        return {"nodes": nodes, "segments": segs, "bbox": list(self.bbox)}


def _elevation_field(rng: np.random.Generator, variation: float):
    phases = rng.uniform(0, 2 * np.pi, size=4)
    scales = rng.uniform(1300, 2600, size=4)

    def f(x: np.ndarray | float, y: np.ndarray | float):
        h = (0.55 * np.sin(x / scales[0] + phases[0]) * np.cos(y / scales[1] + phases[1])
             + 0.45 * np.sin((x + y) / scales[2] + phases[2]) * np.sin((x - y) / scales[3] + phases[3]))
        return 200.0 + variation * (h + 1.0) / 2.0

    return f


def generate_road_network(target_segments: int, seed: int, elevation_variation_m: float = 80.0,
                          curvature_bias: float = 0.0, wetness_base: float = 0.3) -> RoadNetwork:
    if target_segments < 3:
        raise ValueError("target_segments must be >= 3")
    rng = np.random.default_rng(seed)

    n_nodes = max(4, int(round(target_segments * 0.75)))
    cols = int(np.ceil(np.sqrt(n_nodes)))
    rows = int(np.ceil(n_nodes / cols))
    spacing = 900.0
    pts = []
    for r in range(rows):
        for c in range(cols):
            pts.append([c * spacing + rng.uniform(-0.3, 0.3) * spacing,
                        r * spacing + rng.uniform(-0.3, 0.3) * spacing])
    pts = np.asarray(pts[:n_nodes])

    tri = Delaunay(pts)
    cand: set[tuple[int, int]] = set()
    for simplex in tri.simplices:
        for a in range(3):
            u, v = int(simplex[a]), int(simplex[(a + 1) % 3])
            cand.add((min(u, v), max(u, v)))
    cand_list = sorted(cand, key=lambda e: (float(np.linalg.norm(pts[e[0]] - pts[e[1]])), e))
    lengths = np.array([np.linalg.norm(pts[u] - pts[v]) for u, v in cand_list])
    median = float(np.median(lengths))
    short = [e for e, L in zip(cand_list, lengths) if L <= 1.9 * median]

    full = nx.Graph()
    full.add_nodes_from(range(n_nodes))
    g_short = nx.Graph()
    g_short.add_nodes_from(range(n_nodes))
    g_short.add_edges_from(short)
    pool = short if nx.is_connected(g_short) else cand_list
    for u, v in pool:
        full.add_edge(u, v, w=float(np.linalg.norm(pts[u] - pts[v])))
    mst = nx.minimum_spanning_tree(full, weight="w", algorithm="kruskal")
    chosen = sorted((min(u, v), max(u, v)) for u, v in mst.edges())
    for e in pool:
        if len(chosen) >= target_segments:
            break
        if e not in chosen:
            chosen.append(e)
    chosen = sorted(chosen)

    elev = _elevation_field(rng, elevation_variation_m)
    G = nx.Graph()
    for i, (x, y) in enumerate(pts):
        G.add_node(i, x=float(x), y=float(y), z=float(elev(x, y)))

    n = len(chosen)
    seg_ids = [f"S{i + 1:02d}" for i in range(n)]
    curv = np.clip(rng.beta(1.5, 5.0, size=n) + curvature_bias * rng.uniform(0.5, 1.0, size=n), 0, 1)
    polylines, lens, mids, zs, grades = [], [], [], [], []
    for i, (u, v) in enumerate(chosen):
        p0, p1 = pts[u], pts[v]
        d = p1 - p0
        L0 = float(np.linalg.norm(d))
        normal = np.array([-d[1], d[0]]) / max(L0, 1e-9)
        sign = 1.0 if rng.random() < 0.5 else -1.0
        ctrl = (p0 + p1) / 2 + normal * sign * curv[i] * 0.45 * L0
        t = np.linspace(0, 1, 16)[:, None]
        xy = (1 - t) ** 2 * p0 + 2 * (1 - t) * t * ctrl + t ** 2 * p1
        z = elev(xy[:, 0], xy[:, 1])
        poly = np.column_stack([xy, z])
        seglen = float(np.sum(np.linalg.norm(np.diff(poly, axis=0), axis=1)))
        polylines.append(poly)
        lens.append(seglen)
        mids.append(xy[len(xy) // 2])
        zs.append(float(np.mean(z)))
        grades.append(abs(float(z[-1] - z[0])) / seglen)
        G.add_edge(u, v, segment_id=seg_ids[i], length_m=seglen)

    lens_a = np.array(lens)
    zs_a = np.array(zs)
    order = np.argsort(-lens_a, kind="stable")
    road_type = ["rural"] * n
    for rank, idx in enumerate(order):
        if rank < max(1, n // 4):
            road_type[idx] = "highway"
        elif rank < n // 2:
            road_type[idx] = "arterial"
    if elevation_variation_m >= 300:
        hi = np.quantile(zs_a, 0.7)
        for i in range(n):
            if zs_a[i] >= hi and road_type[i] != "highway":
                road_type[i] = "mountain_pass"
    speed = [{"highway": "high", "arterial": "medium", "rural": "low", "mountain_pass": "low"}[r] for r in road_type]

    node_segs: dict[int, list[int]] = {k: [] for k in range(n_nodes)}
    for i, (u, v) in enumerate(chosen):
        node_segs[u].append(i)
        node_segs[v].append(i)
    neighbors = [sorted({j for node in chosen[i] for j in node_segs[node] if j != i}) for i in range(n)]

    wet = np.clip(wetness_base + rng.normal(0, 0.08, size=n), 0, 1)
    all_xy = np.vstack([p[:, :2] for p in polylines])
    bbox = (float(all_xy[:, 0].min()), float(all_xy[:, 1].min()), float(all_xy[:, 0].max()), float(all_xy[:, 1].max()))

    net = RoadNetwork(G, seg_ids, chosen, np.array(mids), lens_a, zs_a, curv, np.array(grades), wet,
                      road_type, speed, polylines, neighbors, bbox)
    validate_network(net)
    return net


def validate_network(net: RoadNetwork) -> None:
    if net.n == 0:
        raise ValueError("road network has no segments")
    if not nx.is_connected(net.graph):
        raise ValueError("road network is disconnected")
    if np.any(net.lengths_m <= 0) or not np.all(np.isfinite(net.lengths_m)):
        raise ValueError("road segment lengths must be positive and finite")
