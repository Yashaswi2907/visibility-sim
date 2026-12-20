"""Find Your Safest Route: start → destination → compare the provider's route alternatives by modelled winter risk."""
from __future__ import annotations

import json

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from ..reports import exporters
from ..services.context import AppContext
from ..services.jobs import PROGRESS_KEY, RESULT_KEY, ROUTE_KEY, SNAPSHOT_KEYS
from ..simulation.route_analysis import STAGES, RouteAnalysisRequest, resolve_departure
from ..storage.base import new_id, now_iso
from .deps import ctx_dep, current_user
from .geo_routes import _providers, _rate, log
from .simulation_routes import ACTIVE, owned_or_admin, sim_out

router = APIRouter(tags=["route finder"])


def route_settings(sc) -> dict:
    return {"w_high_pct": sc.route_w_high_pct, "w_critical_pct": sc.route_w_critical_pct, "w_peak": sc.route_w_peak,
            "tie_margin": sc.route_tie_margin, "segment_target_km": sc.route_segment_target_km,
            "weather_spacing_km": sc.route_weather_spacing_km, "spinup_h": sc.route_spinup_h,
            "time_step_min": sc.check_time_step_min}


def model_params(sc) -> dict:
    return {"rh_threshold_pct": sc.fog_rh_threshold_pct, "tau_c": sc.fog_tau_c, "formation_strength": sc.fog_formation_strength,
            "dissipation_rate": sc.fog_dissipation_rate, "diffusion_coeff": sc.fog_diffusion_coeff,
            "advection_coupling": sc.fog_advection_coupling, "washout_per_mm": sc.fog_washout_per_mm,
            "elevation_adjustment": sc.fog_elevation_adjustment}


def create_route_analysis(ctx: AppContext, user: dict, req: RouteAnalysisRequest) -> dict:
    try:
        resolve_departure(req.departure)
    except ValueError as e:
        raise HTTPException(422, str(e)) from None
    sc = ctx.system_config()
    active = sum(ctx.repo.list_simulations(user_id=user["id"], status=s, page_size=200)["total"] for s in ACTIVE)
    if active >= sc.max_concurrent_jobs_per_user:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "You already have analyses running. Please wait for them to finish.")
    name = f"{req.origin.name} → {req.destination.name}"[:120]
    sim_id = new_id("sim")
    rec = {"id": sim_id, "user_id": user["id"], "scenario_id": "route", "scenario_name": name, "status": "QUEUED",
           "created_at": now_iso(), "duration_h": None, "resource_budget": None, "optimization_method": None,
           "execution_env": ctx.settings.mode,
           "config": {"mode": "route", "request": req.model_dump(mode="json"), "model": model_params(sc),
                      "route_settings": route_settings(sc), "system": {k: getattr(sc, k) for k in SNAPSHOT_KEYS}}}
    sim = ctx.repo.create_simulation(rec)
    try:
        ctx.dispatcher.submit(sim_id)
    except Exception as e:  # noqa: BLE001
        log.exception("dispatch failed")
        ctx.repo.update_simulation(sim_id, status="FAILED", error=f"dispatch failed: {type(e).__name__}")
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "could not start the analysis worker") from None
    ctx.audit(user["email"], "route.analyze", sim_id, details={"route": name, "departure": req.departure})
    return ctx.repo.get_simulation(sim_id) or sim


@router.post("/api/routes/analyze", status_code=202)
def analyze(req: RouteAnalysisRequest, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    return sim_out(create_route_analysis(ctx, user, req))


def _route_sim(ctx: AppContext, sim_id: str, user: dict) -> dict:
    sim = owned_or_admin(ctx, sim_id, user)
    if sim["config"].get("mode") != "route":
        raise HTTPException(404, "not a route analysis")
    return sim


@router.get("/api/routes/{sim_id}/progress")
def progress(sim_id: str, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    sim = _route_sim(ctx, sim_id, user)
    key = PROGRESS_KEY.format(sim_id=sim_id)
    p = json.loads(ctx.blobs.get_bytes(key)) if ctx.blobs.exists(key) else {"stage": None, "detail": {}}
    return {"status": sim["status"], "error": sim.get("error"), "stages": STAGES, "stage": p.get("stage"),
            "detail": p.get("detail", {}), "updated_at": p.get("updated_at")}


@router.get("/api/routes/{sim_id}")
def result(sim_id: str, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    sim = _route_sim(ctx, sim_id, user)
    if sim["status"] != "COMPLETED":
        raise HTTPException(status.HTTP_409_CONFLICT, f"analysis is {sim['status']}")
    return {"simulation": sim_out(sim), **json.loads(ctx.blobs.get_bytes(RESULT_KEY.format(sim_id=sim_id)))}


@router.get("/api/routes/{sim_id}/route/{k}")
def route_full(sim_id: str, k: int, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    """Full engine output for one route (timeline, 3D digital twin, technical inspection)."""
    _route_sim(ctx, sim_id, user)
    key = ROUTE_KEY.format(sim_id=sim_id, k=k)
    if not ctx.blobs.exists(key):
        raise HTTPException(404, "this route was not evaluated")
    return {"result": json.loads(ctx.blobs.get_bytes(key)), "optimization": {"runs": {}}}


@router.post("/api/routes/{sim_id}/cancel")
def cancel(sim_id: str, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    sim = _route_sim(ctx, sim_id, user)
    if sim["status"] not in ACTIVE:
        raise HTTPException(409, f"analysis is already {sim['status']}")
    ctx.audit(user["email"], "route.cancel", sim_id)
    return sim_out(ctx.repo.update_simulation(sim_id, status="CANCELLED", completed_at=now_iso(), error="Cancelled by the user"))


@router.get("/api/routes/{sim_id}/report")
def report(sim_id: str, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    sim = _route_sim(ctx, sim_id, user)
    if sim["status"] != "COMPLETED":
        raise HTTPException(status.HTTP_409_CONFLICT, f"analysis is {sim['status']}")
    data = exporters.route_pdf(sim, json.loads(ctx.blobs.get_bytes(RESULT_KEY.format(sim_id=sim_id))))
    ctx.blobs.put_bytes(f"simulations/{sim_id}/route_report.pdf", data, "application/pdf")
    return Response(data, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="safest_route_{sim_id}.pdf"'})


@router.get("/api/routes/{sim_id}/export")
def export(sim_id: str, format: str = Query("json", pattern="^(json|csv)$"), user: dict = Depends(current_user),
           ctx: AppContext = Depends(ctx_dep)):
    sim = _route_sim(ctx, sim_id, user)
    if sim["status"] != "COMPLETED":
        raise HTTPException(status.HTTP_409_CONFLICT, f"analysis is {sim['status']}")
    res = json.loads(ctx.blobs.get_bytes(RESULT_KEY.format(sim_id=sim_id)))
    if format == "json":
        return Response(json.dumps(res, indent=1), media_type="application/json",
                        headers={"Content-Disposition": f'attachment; filename="route_analysis_{sim_id}.json"'})
    return Response(exporters.route_csv(res), media_type="text/csv",
                    headers={"Content-Disposition": f'attachment; filename="route_segments_{sim_id}.csv"'})


@router.get("/api/geo/suggest")
def suggest(q: str = Query(min_length=2, max_length=120), user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    """Search-as-you-type suggestions (Photon, falling back to Open-Meteo geocoding)."""
    _rate(ctx, user, "suggest", 90, 60)
    from ..geo.providers import ProviderError
    try:
        return _providers(ctx).suggest(q)
    except ProviderError as e:
        raise HTTPException(503, f"Place suggestions are unavailable right now ({e.message}). Press Enter to search instead.") from None
