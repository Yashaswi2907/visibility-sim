"""HTTP access to external no-cost data providers, with caching and request logging.

Providers (all free, no API key):
- Nominatim (OpenStreetMap Foundation) — place/road search and reverse geocoding.
  Usage policy: https://operations.osmfoundation.org/policies/nominatim/ — max 1 request/s for
  the whole application, identifying User-Agent, results cached, NO autocomplete and no bulk
  geocoding. This module enforces the rate limit globally and the UI only searches on submit.
- Open-Meteo geocoding (GeoNames-based) — fallback for place names when Nominatim refuses.
- Overpass API (several public instances) — OpenStreetMap road geometry, ODbL.
- Open-Meteo forecast / archive / elevation APIs — CC BY 4.0, free for non-commercial use
  (< 10 000 calls/day, 5 000/hour, 600/minute).

Every outbound request is recorded through `RequestLog` (source, outcome, duration, cache hit)
so the admin panel can show real usage and failures. Responses are cached in the blob store.
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import threading
import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

import httpx

log = logging.getLogger("visim.providers")

USER_AGENT = (f"VisibilitySim/1.1 (winter road hazard research prototype; "
              f"contact: {os.getenv('VISIM_CONTACT_EMAIL', 'set VISIM_CONTACT_EMAIL')})")

NOMINATIM_URL = os.getenv("VISIM_NOMINATIM_URL", "https://nominatim.openstreetmap.org")
OM_GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search"
PHOTON_URL = os.getenv("VISIM_PHOTON_URL", "https://photon.komoot.io/api/")
OM_FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
OM_ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
OM_ELEVATION_URL = "https://api.open-meteo.com/v1/elevation"
OVERPASS_URLS = [u.strip() for u in os.getenv(
    "VISIM_OVERPASS_URLS",
    "https://overpass-api.de/api/interpreter,https://maps.mail.ru/osm/tools/overpass/api/interpreter,"
    "https://overpass.kumi.systems/api/interpreter").split(",") if u.strip()]

_NOMINATIM_LOCK = threading.Lock()
_NOMINATIM_LAST = [0.0]
NOMINATIM_MIN_INTERVAL_S = 1.05
# Back-off before each retry of a temporary provider failure (429 / 5xx / network). Retry-After is honoured, capped.
RETRY_DELAYS_S: tuple[float, ...] = (4.0, 12.0)
RETRY_AFTER_CAP_S = 30.0
RETRYABLE = {429, 500, 502, 503, 504}

# Tests replace this with httpx.MockTransport.
_transport: httpx.BaseTransport | None = None


def set_transport(t: httpx.BaseTransport | None) -> None:
    global _transport
    _transport = t


def _client(timeout: float) -> httpx.Client:
    return httpx.Client(headers={"User-Agent": USER_AGENT, "Accept": "application/json"}, timeout=timeout,
                        transport=_transport, follow_redirects=True)


class ProviderError(Exception):
    """An external source failed; the message is safe to show to users."""

    def __init__(self, source: str, message: str, status: int | None = None):
        super().__init__(f"{source}: {message}")
        self.source, self.message, self.status = source, message, status
        self.retry_after: float | None = None


# --------------------------------------------------------------------------- request log + cache

RequestLog = Callable[[dict], None]


def _noop(_: dict) -> None:
    pass


TTL = {  # seconds; None = keep (historical/static data)
    "geocode": 7 * 86400,
    "reverse": 7 * 86400,
    "roads": 7 * 86400,
    "elevation": None,
    "weather_forecast": 30 * 60,
    "weather_current": 15 * 60,
    "weather_historical": None,
}


@dataclass
class DataCache:
    blobs: Any  # BlobStore

    @staticmethod
    def key(kind: str, params: dict) -> str:
        raw = json.dumps(params, sort_keys=True, separators=(",", ":"), default=str)
        return f"{kind}_{hashlib.sha256(raw.encode()).hexdigest()[:20]}"

    def _path(self, kind: str, key: str) -> str:
        return f"cache/{kind}/{key}.json"

    def get(self, kind: str, key: str, allow_stale: bool = False) -> dict | None:
        p = self._path(kind, key)
        if not self.blobs.exists(p):
            return None
        doc = json.loads(self.blobs.get_bytes(p))
        ttl = TTL.get(kind)
        age = time.time() - doc["cached_at_epoch"]
        doc["cache_age_s"] = round(age, 1)
        if ttl is not None and age > ttl and not allow_stale:
            return None
        doc["stale"] = ttl is not None and age > ttl
        return doc

    def put(self, kind: str, key: str, payload: dict, meta: dict | None = None) -> dict:
        doc = {"cached_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
               "cached_at_epoch": time.time(), "kind": kind, "key": key, "meta": meta or {}, "payload": payload}
        self.blobs.put_bytes(self._path(kind, key), json.dumps(doc).encode(), "application/json")
        return doc

    def list(self, kind: str) -> list[dict]:
        out = []
        for k in self.blobs.list_keys(f"cache/{kind}/"):
            try:
                doc = json.loads(self.blobs.get_bytes(k))
            except Exception:  # noqa: BLE001 - a corrupt cache entry is skipped, not fatal
                continue
            out.append({"key": doc.get("key"), "cached_at": doc.get("cached_at"), "meta": doc.get("meta", {}),
                        "bytes": len(json.dumps(doc.get("payload")))})
        return out


@dataclass
class Providers:
    cache: DataCache
    record: RequestLog = _noop

    # ------------------------------------------------------------------ low-level
    def _get(self, source: str, kind: str, url: str, params: dict | None = None, data: dict | None = None,
             timeout: float = 30.0, detail: dict | None = None, retries: int = 0) -> Any:
        """One provider request. With retries > 0, temporary failures (rate limit, 5xx, network) are retried
        after RETRY_DELAYS_S (or the provider's Retry-After). Every attempt is written to the request log."""
        attempt = 0
        while True:
            try:
                return self._get_once(source, kind, url, params, data, timeout, {**(detail or {}), "attempt": attempt + 1})
            except ProviderError as e:
                temporary = e.status in RETRYABLE or e.status is None
                if not temporary or attempt >= min(retries, len(RETRY_DELAYS_S)):
                    if attempt and temporary:
                        e.message = f"{e.message} (after {attempt + 1} attempts)"
                    raise
                delay = RETRY_DELAYS_S[attempt]
                if e.retry_after is not None:
                    delay = min(max(delay, e.retry_after), RETRY_AFTER_CAP_S)
                log.info("%s %s failed (%s); retrying in %.0f s", source, kind, e.message, delay)
                time.sleep(delay)
                attempt += 1

    def _post_json(self, source: str, kind: str, url: str, json: dict, headers: dict, timeout: float = 30.0) -> Any:
        """JSON POST (Google Routes). Headers carry the server-side key; they are never logged."""
        return self._get_once(source, kind, url, None, None, timeout, {"post": True}, json_body=json, headers=headers)

    def _get_once(self, source: str, kind: str, url: str, params: dict | None, data: dict | None,
                  timeout: float, detail: dict, json_body: dict | None = None, headers: dict | None = None) -> Any:
        t0 = time.perf_counter()
        rec = {"source": source, "kind": kind, "cached": False, "detail": detail or {}}
        try:
            with _client(timeout) as c:
                if json_body is not None:
                    r = c.post(url, json=json_body, headers=headers or {})
                else:
                    r = c.post(url, data=data) if data is not None else c.get(url, params=params)
            rec["status_code"] = r.status_code
            if r.status_code >= 400:
                msg = {403: "access refused by the provider (blocked or usage policy)",
                       429: "rate limit reached at the provider",
                       504: "provider timed out"}.get(r.status_code, f"HTTP {r.status_code}")
                text = r.text[:200].strip()
                if text and r.status_code == 400:
                    try:
                        msg = f"HTTP 400: {r.json().get('reason', text)}"
                    except ValueError:
                        msg = f"HTTP 400: {text}"
                err = ProviderError(source, msg, r.status_code)
                ra = r.headers.get("Retry-After")
                if ra and ra.strip().isdigit():
                    err.retry_after = float(ra.strip())
                raise err
            try:
                body = r.json()
            except ValueError as e:
                raise ProviderError(source, "response was not valid JSON", r.status_code) from e
            if isinstance(body, dict) and body.get("error") is True:
                raise ProviderError(source, str(body.get("reason", "provider reported an error")), r.status_code)
            rec["ok"] = True
            return body
        except ProviderError as e:
            rec["ok"], rec["error"] = False, e.message
            raise
        except httpx.HTTPError as e:
            rec["ok"], rec["error"] = False, f"network error: {type(e).__name__}"
            raise ProviderError(source, f"could not reach the provider ({type(e).__name__})") from e
        finally:
            rec["duration_ms"] = round(1000 * (time.perf_counter() - t0), 1)
            try:
                self.record(rec)
            except Exception:  # noqa: BLE001 - logging must not break the request
                log.exception("request log failed")

    def _cached(self, kind: str, params: dict, fetch: Callable[[], tuple[Any, dict]], source: str,
                refresh: bool = False) -> dict:
        key = DataCache.key(kind, params)
        if not refresh:
            hit = self.cache.get(kind, key)
            if hit is not None:
                self.record({"source": source, "kind": kind, "cached": True, "ok": True, "duration_ms": 0.0,
                             "detail": {"cache_key": key}})
                return {**hit["payload"], "_cache": {"hit": True, "cached_at": hit["cached_at"], "key": key,
                                                     "age_s": hit["cache_age_s"]}}
        payload, meta = fetch()
        doc = self.cache.put(kind, key, payload, meta)
        return {**payload, "_cache": {"hit": False, "cached_at": doc["cached_at"], "key": key, "age_s": 0.0}}

    def stale(self, kind: str, params: dict) -> dict | None:
        """A cached copy regardless of age, for explicit 'use cached data' fallbacks."""
        hit = self.cache.get(kind, DataCache.key(kind, params), allow_stale=True)
        if hit is None:
            return None
        return {**hit["payload"], "_cache": {"hit": True, "cached_at": hit["cached_at"], "age_s": hit["cache_age_s"],
                                             "stale": hit.get("stale", False)}}

    # ------------------------------------------------------------------ geocoding
    def _nominatim_wait(self) -> None:
        # Process-wide: Nominatim allows at most 1 request/s for the whole application.
        with _NOMINATIM_LOCK:
            gap = time.monotonic() - _NOMINATIM_LAST[0]
            if gap < NOMINATIM_MIN_INTERVAL_S:
                time.sleep(NOMINATIM_MIN_INTERVAL_S - gap)
            _NOMINATIM_LAST[0] = time.monotonic()

    def search(self, q: str, limit: int = 8) -> dict:
        q = " ".join(q.split())
        params = {"q": q.lower(), "limit": limit}

        def fetch():
            errors = []
            try:
                self._nominatim_wait()
                body = self._get("nominatim", "geocode", f"{NOMINATIM_URL}/search",
                                 params={"q": q, "format": "jsonv2", "addressdetails": 1, "limit": limit}, timeout=15)
                return {"source": "nominatim", "results": [_nominatim_item(i) for i in body]}, {"q": q}
            except ProviderError as e:
                errors.append(e.message)
            body = self._get("open-meteo-geocoding", "geocode", OM_GEOCODE_URL,
                             params={"name": q, "count": limit, "language": "en", "format": "json"}, timeout=15)
            return ({"source": "open-meteo-geocoding", "fallback_reason": f"Nominatim unavailable: {errors[0]}",
                     "results": [_om_geo_item(i) for i in body.get("results", [])]}, {"q": q})

        return self._cached("geocode", params, fetch, "nominatim")

    def reverse(self, lat: float, lon: float) -> dict:
        params = {"lat": round(lat, 5), "lon": round(lon, 5)}

        def fetch():
            self._nominatim_wait()
            body = self._get("nominatim", "reverse", f"{NOMINATIM_URL}/reverse",
                             params={"lat": lat, "lon": lon, "format": "jsonv2", "addressdetails": 1, "zoom": 14},
                             timeout=15)
            if "error" in body:
                raise ProviderError("nominatim", str(body["error"]))
            return {"source": "nominatim", "result": _nominatim_item(body)}, params

        return self._cached("reverse", params, fetch, "nominatim")

    # ------------------------------------------------------------------ roads
    def overpass(self, query: str, region_id: str, classes: list[str], refresh: bool = False) -> dict:
        params = {"region_id": region_id, "classes": sorted(classes), "v": 2}

        def fetch():
            errors = []
            for url in OVERPASS_URLS:
                try:
                    body = self._get("overpass", "roads", url, data={"data": query}, timeout=90,
                                     detail={"region_id": region_id, "endpoint": httpx.URL(url).host})
                    if "elements" not in body:
                        raise ProviderError("overpass", "unexpected response format")
                    rem = body.get("remark", "")
                    if "runtime error" in rem.lower():
                        raise ProviderError("overpass", rem[:200])
                    return ({"source": "overpass", "endpoint": url, "osm_base": body.get("osm3s", {}).get("timestamp_osm_base"),
                             "elements": body["elements"]},
                            {"region_id": region_id, "classes": sorted(classes), "endpoint": url,
                             "ways": sum(1 for e in body["elements"] if e.get("type") == "way")})
                except ProviderError as e:
                    errors.append(f"{httpx.URL(url).host}: {e.message}")
            raise ProviderError("overpass", "all Overpass endpoints failed — " + "; ".join(errors))

        return self._cached("roads", params, fetch, "overpass", refresh)

    # ------------------------------------------------------------------ elevation
    def elevation(self, points: list[tuple[float, float]]) -> list[float | None]:
        out: list[float | None] = []
        for i in range(0, len(points), 100):
            batch = [(round(a, 5), round(b, 5)) for a, b in points[i:i + 100]]

            def fetch(batch=batch):
                body = self._get("open-meteo-elevation", "elevation", OM_ELEVATION_URL, timeout=20, retries=1,
                                 params={"latitude": ",".join(str(p[0]) for p in batch),
                                         "longitude": ",".join(str(p[1]) for p in batch)})
                ev = body.get("elevation")
                if not isinstance(ev, list) or len(ev) != len(batch):
                    raise ProviderError("open-meteo-elevation", "unexpected response format")
                return {"elevation": ev}, {"n": len(batch)}

            res = self._cached("elevation", {"pts": batch}, fetch, "open-meteo-elevation")
            out += [None if (v is None or (isinstance(v, float) and v != v)) else float(v) for v in res["elevation"]]
        return out

    # ------------------------------------------------------------------ type-ahead suggestions
    def suggest(self, q: str, limit: int = 6) -> dict:
        """Search-as-you-type. Nominatim forbids autocomplete, so suggestions use Photon (komoot, built for it)
        and fall back to Open-Meteo geocoding. Full address search still uses Nominatim on submit."""
        q = " ".join(q.split())
        params = {"q": q.lower(), "limit": limit}

        def photon():
            body = self._get("photon", "suggest", PHOTON_URL, params={"q": q, "limit": limit, "lang": "en"}, timeout=8,
                             detail={"q": q})
            items = []
            for f in body.get("features", []):
                pr, g = f.get("properties", {}), f.get("geometry", {})
                c = g.get("coordinates") or [None, None]
                if c[0] is None:
                    continue
                parts = [pr.get("name"), pr.get("street"), pr.get("city"), pr.get("state"), pr.get("country")]
                seen, disp = set(), []
                for x in parts:
                    if x and x not in seen:
                        seen.add(x)
                        disp.append(x)
                items.append({"name": pr.get("name") or pr.get("street") or pr.get("city") or q,
                              "display_name": ", ".join(disp), "lat": float(c[1]), "lon": float(c[0]),
                              "type": pr.get("osm_value") or pr.get("type"), "country": pr.get("country"),
                              "region": pr.get("state"), "source": "photon"})
            return {"source": "photon", "results": items}, {"q": q}

        try:
            return self._cached("suggest", {**params, "p": "photon"}, photon, "photon")
        except ProviderError as e:
            first = e.message

        def om():
            body = self._get("open-meteo-geocoding", "suggest", OM_GEOCODE_URL,
                             params={"name": q, "count": limit, "language": "en", "format": "json"}, timeout=8, detail={"q": q})
            return {"source": "open-meteo-geocoding", "results": [_om_geo_item(r) for r in body.get("results", []) or []],
                    "fallback_reason": f"Photon: {first}"}, {"q": q}
        return self._cached("suggest", {**params, "p": "om"}, om, "open-meteo-geocoding")

    # ------------------------------------------------------------------ weather
    def weather(self, mode: str, points: list[tuple[float, float]], start_date: str | None = None,
                end_date: str | None = None, forecast_hours: int = 48, refresh: bool = False,
                past_hours: int = 1) -> dict:
        pts = [(round(a, 4), round(b, 4)) for a, b in points]
        base = {"latitude": ",".join(str(p[0]) for p in pts), "longitude": ",".join(str(p[1]) for p in pts),
                "hourly": ",".join(HOURLY_VARS), "wind_speed_unit": "ms", "timezone": "auto"}
        if mode == "forecast":
            url, kind, src = OM_FORECAST_URL, "weather_forecast", "open-meteo-forecast"
            params = {**base, "current": ",".join(CURRENT_VARS), "forecast_hours": forecast_hours, "past_hours": past_hours}
        elif mode == "current":
            url, kind, src = OM_FORECAST_URL, "weather_current", "open-meteo-forecast"
            params = {**base, "current": ",".join(CURRENT_VARS), "forecast_hours": 1}
            params.pop("hourly")
        elif mode == "historical":
            if not (start_date and end_date):
                raise ProviderError("open-meteo-archive", "start_date and end_date are required")
            url, kind, src = OM_ARCHIVE_URL, "weather_historical", "open-meteo-archive"
            params = {**base, "start_date": start_date, "end_date": end_date}
        else:
            raise ValueError(f"unknown weather mode {mode}")

        def fetch():
            body = self._get(src, kind, url, params=params, timeout=30, detail={"points": len(pts)}, retries=2)
            items = body if isinstance(body, list) else [body]
            return {"mode": mode, "source": src, "endpoint": url, "request": {k: v for k, v in params.items()},
                    "retrieved_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                    "locations": items}, {"mode": mode, "points": len(pts), "start": start_date, "end": end_date}

        return self._cached(kind, params, fetch, src, refresh)

    # ------------------------------------------------------------------ health
    def health(self) -> list[dict]:
        checks = []

        def run(name, fn):
            t0 = time.perf_counter()
            try:
                detail = fn()
                checks.append({"service": name, "status": "ok", "detail": detail,
                               "latency_ms": round(1000 * (time.perf_counter() - t0), 1)})
            except ProviderError as e:
                checks.append({"service": name, "status": "error", "detail": e.message,
                               "latency_ms": round(1000 * (time.perf_counter() - t0), 1)})

        run("open_meteo_forecast", lambda: "temperature at 0,0: "
            f"{self._get('open-meteo-forecast', 'health', OM_FORECAST_URL, params={'latitude': 0, 'longitude': 0, 'current': 'temperature_2m'}, timeout=10)['current']['temperature_2m']} °C")
        def archive_status():
            day = (utcnow() - timedelta(days=7)).strftime("%Y-%m-%d")
            body = self._get("open-meteo-archive", "health", OM_ARCHIVE_URL,
                             params={"latitude": 28.6, "longitude": 77.2, "start_date": day, "end_date": day,
                                     "hourly": "temperature_2m"}, timeout=12)
            n = len(body.get("hourly", {}).get("temperature_2m", []))
            return f"historical archive answered with {n} hourly values for {day}"
        run("open_meteo_archive", archive_status)
        run("open_meteo_elevation", lambda: "elevation API answered: "
            f"{self._get('open-meteo-elevation', 'health', OM_ELEVATION_URL, params={'latitude': 28.6, 'longitude': 77.2}, timeout=10)['elevation']}")

        def overpass_status():
            errors = []
            for url in OVERPASS_URLS:
                try:
                    body = self._get("overpass", "health", url, data={"data": "[out:json][timeout:10];node(1);out ids;"},
                                     timeout=15)
                    return f"{httpx.URL(url).host} answered (OSM base {body.get('osm3s', {}).get('timestamp_osm_base', '?')})"
                except ProviderError as e:
                    errors.append(f"{httpx.URL(url).host}: {e.message}")
            raise ProviderError("overpass", "; ".join(errors))
        run("openstreetmap_overpass", overpass_status)

        def nominatim_status():
            self._nominatim_wait()
            body = self._get("nominatim", "health", f"{NOMINATIM_URL}/status", params={"format": "json"}, timeout=10)
            return f"status {body.get('message', body)}"
        run("nominatim", nominatim_status)

        def routing_status():
            from .routing import OSRM_URL, routing_provider_name
            if routing_provider_name() == "google-routes":
                return "Google Routes API configured with a server key (not called by the health check, because each call is billed)"
            body = self._get("osrm", "health", f"{OSRM_URL}/route/v1/driving/77.2090,28.6139;77.2190,28.6239",
                             params={"overview": "false"}, timeout=10)
            if body.get("code") != "Ok":
                raise ProviderError("osrm", f"code {body.get('code')}")
            return f"{httpx.URL(OSRM_URL).host} answered with a route of {body['routes'][0]['distance'] / 1000:.1f} km"
        run("routing", routing_status)

        def photon_status():
            body = self._get("photon", "health", PHOTON_URL, params={"q": "delhi", "limit": 1}, timeout=8)
            return f"{len(body.get('features', []))} suggestion(s) returned"
        run("place_suggestions_photon", photon_status)
        return checks


CURRENT_VARS = ["temperature_2m", "relative_humidity_2m", "dew_point_2m", "wind_speed_10m", "wind_direction_10m",
                "wind_gusts_10m", "precipitation", "rain", "snowfall", "cloud_cover", "visibility", "weather_code",
                "surface_pressure"]
HOURLY_VARS = ["temperature_2m", "relative_humidity_2m", "dew_point_2m", "wind_speed_10m", "wind_direction_10m",
               "wind_gusts_10m", "precipitation", "rain", "snowfall", "snow_depth", "cloud_cover", "visibility",
               "weather_code", "surface_pressure"]


def _nominatim_item(i: dict) -> dict:
    addr = i.get("address", {}) or {}
    bb = i.get("boundingbox")
    return {
        "name": i.get("name") or (i.get("display_name", "").split(",")[0]),
        "display_name": i.get("display_name"),
        "lat": float(i["lat"]), "lon": float(i["lon"]),
        "type": i.get("addresstype") or i.get("type"), "category": i.get("category"),
        "country": addr.get("country"), "country_code": (addr.get("country_code") or "").upper() or None,
        "region": addr.get("state") or addr.get("region") or addr.get("state_district"),
        "district": addr.get("state_district") or addr.get("county") or addr.get("city_district"),
        "bbox": [float(x) for x in bb] if bb else None,  # [south, north, west, east]
        "osm": f"{i.get('osm_type')}/{i.get('osm_id')}" if i.get("osm_id") else None,
        "source": "nominatim",
    }


def _om_geo_item(i: dict) -> dict:
    return {
        "name": i.get("name"), "display_name": ", ".join(x for x in (i.get("name"), i.get("admin2"), i.get("admin1"),
                                                                    i.get("country")) if x),
        "lat": float(i["latitude"]), "lon": float(i["longitude"]), "type": i.get("feature_code"), "category": "place",
        "country": i.get("country"), "country_code": i.get("country_code"), "region": i.get("admin1"),
        "district": i.get("admin2"), "bbox": None, "osm": None, "elevation_m": i.get("elevation"),
        "source": "open-meteo-geocoding",
    }


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def days_ago(n: int) -> str:
    return (utcnow() - timedelta(days=n)).date().isoformat()
