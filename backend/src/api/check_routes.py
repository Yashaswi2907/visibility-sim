"""Simple User Portal API: one-click road-condition checks, plain-language summaries and saved trips.

The simple flow never asks users for road classes or model parameters. It builds a normal
RealWorldConfig from the administrator's defaults (System Configuration) and submits it through the
same code path as the technical workspace, so the engine, optimiser and storage are identical.
"""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from ..geo.geodesy import haversine_m
from ..geo.regions import Region
from ..reports import exporters
from ..reports.plain import plain_summary
from ..services.context import AppContext
from ..services.jobs import load_optimization, load_result
from ..simulation.realworld import FORECAST_HORIZON_H, LocationInfo, RealModelParams, RealWorldConfig
from ..storage.base import NotFound, new_id, now_iso
from .deps import ctx_dep, current_user
from .geo_routes import create_real_sim
from .simulation_routes import owned_or_admin, sim_out

router = APIRouter(tags=["simple user flow"])

When = Literal["now", "next_hours", "tomorrow", "custom"]
Area = Literal["nearby", "small", "large"]
WHEN_TEXT = {"now": "Current conditions (next 6 hours)", "next_hours": "Next 12 hours",
             "tomorrow": "Tomorrow, 00:00–12:00", "custom": "Chosen date and time"}


class Place(BaseModel):
    model_config = ConfigDict(extra="ignore")
    name: str = Field(min_length=1, max_length=200)
    display_name: str | None = Field(None, max_length=400)
    lat: float = Field(ge=-85, le=85)
    lon: float = Field(ge=-180, le=180)
    country: str | None = None
    region: str | None = None
    source: str | None = None


class CheckRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    place: Place
    area: Area = "small"
    when: When = "now"
    start_local: str | None = Field(None, description="YYYY-MM-DDTHH:MM, local time of the place (tomorrow/custom)")


def _timing(req_when: When, start_local: str | None) -> dict:
    """Map a simple time choice to weather mode, start and duration. Raises 422 with a readable message."""
    if req_when == "now":
        return {"weather_mode": "forecast", "duration_h": 6}
    if req_when == "next_hours":
        return {"weather_mode": "forecast", "duration_h": 12}
    if not start_local:
        raise HTTPException(422, "Please choose a date and time.")
    try:
        t = datetime.fromisoformat(start_local).replace(minute=0, second=0, microsecond=0)
    except ValueError:
        raise HTTPException(422, "The date and time could not be read.") from None
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    if t <= now - timedelta(days=2, hours=14):
        if t.year < 1950:
            raise HTTPException(422, "Weather history is available from 1950 onwards.")
        return {"weather_mode": "historical", "start_date": t.date().isoformat(), "start_hour": t.hour, "duration_h": 12}
    if t < now - timedelta(hours=14):
        raise HTTPException(422, "Times from the last two days are not available yet. Choose 'Current conditions', "
                                 "or a date at least two days ago to replay past weather.")
    if t > now + timedelta(hours=FORECAST_HORIZON_H - 12):
        raise HTTPException(422, f"Forecasts are available for about the next {(FORECAST_HORIZON_H - 12) // 24} days.")
    if t < now:  # earlier today: the forecast data start at the current hour
        return {"weather_mode": "forecast", "duration_h": 12}
    return {"weather_mode": "forecast", "forecast_start_local": t.strftime("%Y-%m-%dT%H:%M"), "duration_h": 12}


def build_check_config(ctx: AppContext, place: Place, region: Region, req_when: When, start_local: str | None) -> RealWorldConfig:
    sc = ctx.system_config()
    tm = _timing(req_when, start_local)
    model = RealModelParams(rh_threshold_pct=sc.fog_rh_threshold_pct, tau_c=sc.fog_tau_c,
                            formation_strength=sc.fog_formation_strength, dissipation_rate=sc.fog_dissipation_rate,
                            diffusion_coeff=sc.fog_diffusion_coeff, advection_coupling=sc.fog_advection_coupling,
                            washout_per_mm=sc.fog_washout_per_mm, elevation_adjustment=sc.fog_elevation_adjustment)
    try:
        return RealWorldConfig(location=LocationInfo(**place.model_dump()), region=region,
                               road_classes=list(sc.check_road_classes), time_step_min=sc.check_time_step_min,
                               resource_budget=sc.check_resource_budget, optimizer=sc.check_optimizer, model=model,
                               auto_reduce_classes=True, **tm)
    except ValidationError as e:
        raise HTTPException(422, "; ".join(str(x.get("msg", "")).removeprefix("Value error, ") for x in e.errors())) from None


def _radius(ctx: AppContext, area: Area) -> float:
    sc = ctx.system_config()
    return {"nearby": sc.check_radius_nearby_m, "small": sc.check_radius_small_m, "large": sc.check_radius_large_m}[area]


@router.post("/api/checks", status_code=202)
def start_check(body: CheckRequest, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    """'Check road conditions': one request runs the whole pipeline in the background."""
    region = Region(kind="circle", center=(body.place.lat, body.place.lon), radius_m=_radius(ctx, body.area),
                    label=body.place.name)
    cfg = build_check_config(ctx, body.place, region, body.when, body.start_local)
    sim = create_real_sim(ctx, user, cfg, origin="check")
    return {**sim_out(sim), "when_text": WHEN_TEXT[body.when]}


@router.get("/api/simulations/{sim_id}/summary")
def summary(sim_id: str, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    sim = owned_or_admin(ctx, sim_id, user)
    if sim["status"] != "COMPLETED":
        raise HTTPException(status.HTTP_409_CONFLICT, f"simulation is {sim['status']}")
    try:
        result = load_result(ctx.blobs, sim)
    except NotFound:
        raise HTTPException(status.HTTP_410_GONE, "stored result object is missing") from None
    return {"simulation": sim_out(sim), **plain_summary(result, load_optimization(ctx.blobs, sim_id))}


# ============================================================================ trips (saved journeys)
class TripRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str | None = Field(None, max_length=120)
    origin: Place
    destination: Place
    analysis_id: str | None = Field(None, description="an existing route analysis of this journey to attach")


class RecheckRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    departure: str = "now"


def _trips_key(uid: str) -> str:
    return f"users/{uid}/trips.json"


def _load_trips(ctx: AppContext, uid: str) -> list[dict]:
    k = _trips_key(uid)
    return json.loads(ctx.blobs.get_bytes(k)) if ctx.blobs.exists(k) else []


def _save_trips(ctx: AppContext, uid: str, trips: list[dict]) -> None:
    ctx.blobs.put_bytes(_trips_key(uid), json.dumps(trips).encode(), "application/json")


def _with_status(ctx: AppContext, t: dict) -> dict:
    out = []
    for a in t["analyses"]:
        sim = ctx.repo.get_simulation(a["simulation_id"])
        summ = (sim or {}).get("summary") or {}
        out.append({**a, "status": sim["status"] if sim else "DELETED", "error": (sim or {}).get("error"),
                     "recommended": summ.get("recommended"), "recommended_level": summ.get("recommended_level"),
                     "departure_local": summ.get("departure_local")})
    return {**t, "analyses": out}


def _owned_route(ctx: AppContext, user: dict, sim_id: str) -> dict:
    sim = owned_or_admin(ctx, sim_id, user)
    if sim["config"].get("mode") != "route":
        raise HTTPException(422, "only route analyses can be attached to a trip")
    return sim


@router.post("/api/trips", status_code=201)
def create_trip(body: TripRequest, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    trips = _load_trips(ctx, user["id"])
    if len(trips) >= 50:
        raise HTTPException(422, "You can keep up to 50 trips. Delete an old trip first.")
    analyses = []
    if body.analysis_id:
        sim = _owned_route(ctx, user, body.analysis_id)
        analyses.append({"simulation_id": sim["id"], "created_at": sim["created_at"]})
    trip = {"id": new_id("trip"), "name": body.name or f"{body.origin.name} → {body.destination.name}",
            "origin": body.origin.model_dump(), "destination": body.destination.model_dump(),
            "straight_line_km": round(float(haversine_m(body.origin.lat, body.origin.lon,
                                                        body.destination.lat, body.destination.lon)) / 1000, 1),
            "analyses": analyses, "created_at": now_iso()}
    trips.insert(0, trip)
    _save_trips(ctx, user["id"], trips)
    ctx.audit(user["email"], "trip.create", trip["id"])
    return _with_status(ctx, trip)


@router.post("/api/trips/{trip_id}/recheck", status_code=202)
def recheck_trip(trip_id: str, body: RecheckRequest, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    """Run a fresh route analysis for a saved journey."""
    from ..simulation.route_analysis import PlacePoint, RouteAnalysisRequest
    from .route_routes import create_route_analysis
    trips = _load_trips(ctx, user["id"])
    t = next((x for x in trips if x["id"] == trip_id), None)
    if t is None:
        raise HTTPException(404, "trip not found")
    sim = create_route_analysis(ctx, user, RouteAnalysisRequest(origin=PlacePoint(**t["origin"]),
                                                                destination=PlacePoint(**t["destination"]),
                                                                departure=body.departure))
    t["analyses"].insert(0, {"simulation_id": sim["id"], "created_at": sim["created_at"]})
    t["analyses"] = t["analyses"][:20]
    _save_trips(ctx, user["id"], trips)
    return sim_out(sim)


@router.get("/api/trips")
def list_trips(user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    return {"items": [_with_status(ctx, t) for t in _load_trips(ctx, user["id"])]}


@router.delete("/api/trips/{trip_id}", status_code=204)
def delete_trip(trip_id: str, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    trips = _load_trips(ctx, user["id"])
    keep = [t for t in trips if t["id"] != trip_id]
    if len(keep) == len(trips):
        raise HTTPException(404, "trip not found")
    _save_trips(ctx, user["id"], keep)
    ctx.audit(user["email"], "trip.delete", trip_id)
    return Response(status_code=204)


# ============================================================================ user report
@router.get("/api/simulations/{sim_id}/report")
def user_report(sim_id: str, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    """Plain-language PDF for ordinary users (the technical PDF stays at /export?format=pdf)."""
    sim = owned_or_admin(ctx, sim_id, user)
    if sim["status"] != "COMPLETED":
        raise HTTPException(status.HTTP_409_CONFLICT, f"simulation is {sim['status']}")
    try:
        result = load_result(ctx.blobs, sim)
    except NotFound:
        raise HTTPException(status.HTTP_410_GONE, "stored result object is missing") from None
    data = exporters.user_pdf(sim, result, load_optimization(ctx.blobs, sim_id))
    ctx.blobs.put_bytes(f"simulations/{sim_id}/road_conditions.pdf", data, "application/pdf")
    return Response(data, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="road_conditions_{sim_id}.pdf"'})


