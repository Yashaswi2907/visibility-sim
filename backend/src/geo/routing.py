"""Route alternatives from a routing provider.

Default: OSRM (open-source, OpenStreetMap data; no key, no billing). The public demo server
router.project-osrm.org is meant for light use: set VISIM_OSRM_URL to your own OSRM for production.

Optional: Google Routes API (computeRoutes with computeAlternativeRoutes). It is only used when an
administrator sets a SERVER-side key in VISIM_GOOGLE_ROUTES_KEY. Google bills this API, so it is never
enabled implicitly. The browser Maps key is never used for routing.

Every route returned here is a real provider response. Nothing is invented: if the provider returns a
single route, the analysis compares a single route and says so.
"""
from __future__ import annotations

import os
from .geodesy import haversine_m
from .polyline import decode
from .providers import TTL, ProviderError, Providers

OSRM_URL = os.getenv("VISIM_OSRM_URL", "https://router.project-osrm.org").rstrip("/")
GOOGLE_ROUTES_URL = "https://routes.googleapis.com/directions/v2:computeRoutes"
MAX_ALTERNATIVES = 3
TTL.setdefault("routes", 24 * 3600)
TTL.setdefault("suggest", 7 * 24 * 3600)


def routing_provider_name() -> str:
    return "google-routes" if os.getenv("VISIM_GOOGLE_ROUTES_KEY") else "osrm"


def _norm_osrm(body: dict) -> list[dict]:
    if body.get("code") != "Ok":
        raise ProviderError("osrm", f"routing failed: {body.get('code')} {body.get('message', '')}".strip())
    routes = []
    for i, r in enumerate(body.get("routes", [])[:MAX_ALTERNATIVES]):
        steps = []
        for leg in r.get("legs", []):
            for st in leg.get("steps", []):
                g = st.get("geometry")
                coords = decode(g) if isinstance(g, str) and g else []
                if len(coords) >= 2:
                    steps.append({"name": st.get("name") or None, "ref": st.get("ref") or None,
                                  "distance_m": float(st.get("distance", 0)), "duration_s": float(st.get("duration", 0)),
                                  "coords": coords})
        geom = r.get("geometry")
        coords = decode(geom) if isinstance(geom, str) else []
        if len(coords) < 2 and steps:   # overview=false: rebuild the line from the steps
            coords = [c for st in steps for c in st["coords"]]
        if len(coords) < 2:
            continue
        summary = ", ".join(x for x in (leg.get("summary") for leg in r.get("legs", [])) if x) or None
        routes.append({"index": i, "distance_m": float(r.get("distance", 0)), "duration_s": float(r.get("duration", 0)),
                       "coords": coords, "steps": steps, "summary": summary})
    return routes


def _norm_google(body: dict) -> list[dict]:
    routes = []
    for i, r in enumerate(body.get("routes", [])[:MAX_ALTERNATIVES]):
        enc = (r.get("polyline") or {}).get("encodedPolyline")
        if not enc:
            continue
        steps = []
        for leg in r.get("legs", []):
            for st in leg.get("steps", []):
                e = (st.get("polyline") or {}).get("encodedPolyline")
                if not e:
                    continue
                dur = str(st.get("staticDuration", "0s")).rstrip("s") or "0"
                steps.append({"name": None, "ref": None, "distance_m": float(st.get("distanceMeters", 0)),
                              "duration_s": float(dur), "coords": decode(e),
                              "instruction": (st.get("navigationInstruction") or {}).get("instructions")})
        dur = str(r.get("duration", "0s")).rstrip("s") or "0"
        routes.append({"index": i, "distance_m": float(r.get("distanceMeters", 0)), "duration_s": float(dur),
                       "coords": decode(enc), "steps": steps, "summary": r.get("description") or None})
    return routes


def get_routes(p: Providers, origin: tuple[float, float], dest: tuple[float, float], refresh: bool = False) -> dict:
    """Route alternatives between two (lat, lon) points, normalised to one format."""
    if float(haversine_m(origin[0], origin[1], dest[0], dest[1])) < 300:
        raise ProviderError("routing", "start and destination are less than 300 m apart")
    o = (round(origin[0], 5), round(origin[1], 5))
    d = (round(dest[0], 5), round(dest[1], 5))
    key = os.getenv("VISIM_GOOGLE_ROUTES_KEY")
    if key:
        params = {"provider": "google-routes", "o": o, "d": d}

        def fetch_g():
            body = p._post_json("google-routes", "routes", GOOGLE_ROUTES_URL, json={
                "origin": {"location": {"latLng": {"latitude": o[0], "longitude": o[1]}}},
                "destination": {"location": {"latLng": {"latitude": d[0], "longitude": d[1]}}},
                "travelMode": "DRIVE", "routingPreference": "TRAFFIC_UNAWARE", "computeAlternativeRoutes": True,
                "polylineEncoding": "ENCODED_POLYLINE"}, headers={
                "X-Goog-Api-Key": key,
                "X-Goog-FieldMask": "routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline,routes.description,"
                                    "routes.legs.steps.distanceMeters,routes.legs.steps.staticDuration,"
                                    "routes.legs.steps.polyline.encodedPolyline,routes.legs.steps.navigationInstruction"})
            routes = _norm_google(body)
            if not routes:
                raise ProviderError("google-routes", "no route was returned for these places")
            return ({"provider": "google-routes", "provider_name": "Google Routes API", "routes": routes,
                     "licence": "Google Maps Platform Terms of Service"}, {"routes": len(routes)})
        return p._cached("routes", params, fetch_g, "google-routes", refresh)

    params = {"provider": "osrm", "url": OSRM_URL, "o": o, "d": d, "v": 1}

    def fetch():
        body = p._get("osrm", "routes", f"{OSRM_URL}/route/v1/driving/{o[1]},{o[0]};{d[1]},{d[0]}",
                      params={"alternatives": str(MAX_ALTERNATIVES), "steps": "true", "overview": "full",
                              "geometries": "polyline", "annotations": "false"}, timeout=40, retries=1,
                      detail={"origin": o, "destination": d})
        routes = _norm_osrm(body)
        if not routes:
            raise ProviderError("osrm", "no drivable route was found between these places")
        return ({"provider": "osrm", "provider_name": "OSRM (OpenStreetMap data)", "endpoint": OSRM_URL, "routes": routes,
                 "licence": "Route data © OpenStreetMap contributors (ODbL); OSRM"}, {"routes": len(routes)})
    return p._cached("routes", params, fetch, "osrm", refresh)


