"""Google encoded-polyline format (used by OSRM `geometries=polyline` and Google Routes)."""
from __future__ import annotations


def decode(s: str, precision: int = 5) -> list[tuple[float, float]]:
    idx = lat = lng = 0
    out: list[tuple[float, float]] = []
    f = 10 ** precision
    n = len(s)
    while idx < n:
        vals = []
        for _ in range(2):
            shift = res = 0
            while True:
                if idx >= n:
                    raise ValueError("truncated polyline")
                b = ord(s[idx]) - 63
                idx += 1
                res |= (b & 0x1F) << shift
                shift += 5
                if b < 0x20:
                    break
            vals.append(~(res >> 1) if res & 1 else res >> 1)
        lat += vals[0]
        lng += vals[1]
        out.append((lat / f, lng / f))
    return out


def encode(coords: list[tuple[float, float]], precision: int = 5) -> str:
    f = 10 ** precision
    out, plat, plng = [], 0, 0
    for la, lo in coords:
        ila, ilo = round(la * f), round(lo * f)
        for d in (ila - plat, ilo - plng):
            v = ~(d << 1) if d < 0 else d << 1
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1F)) + 63))
                v >>= 5
            out.append(chr(v + 63))
        plat, plng = ila, ilo
    return "".join(out)
