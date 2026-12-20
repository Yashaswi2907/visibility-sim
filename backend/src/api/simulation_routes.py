from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status

from ..reports import exporters
from ..schemas.api import OptimizeRequest, SimulationRequest
from ..schemas.scenario import ScenarioParams, SimulationConfig
from ..services.context import AppContext
from ..services.jobs import SNAPSHOT_KEYS, load_optimization, load_result, record_run, run_optimizer, save_optimization
from ..storage.base import NotFound, new_id, now_iso
from .deps import ctx_dep, current_user, paging
from .scenario_routes import visible_to

log = logging.getLogger("visim.api.sim")
router = APIRouter(prefix="/api/simulations", tags=["simulations"])

ACTIVE = {"QUEUED", "RUNNING"}


def owned_or_admin(ctx: AppContext, sim_id: str, user: dict) -> dict:
    sim = ctx.repo.get_simulation(sim_id)
    if sim is None or (sim["user_id"] != user["id"] and user["role"] != "ADMIN"):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "simulation not found")
    return sim


def sim_out(sim: dict) -> dict:
    return {k: v for k, v in sim.items() if k != "result_key"}


@router.post("", status_code=202)
def submit(body: SimulationRequest, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    sc = ctx.system_config()
    scenario = None
    if body.scenario_id:
        scenario = ctx.repo.get_scenario(body.scenario_id)
        if scenario is None or not visible_to(scenario, user):
            raise HTTPException(status.HTTP_404_NOT_FOUND, "scenario not found")
    params = body.params or ScenarioParams(**scenario["params"])
    duration = body.duration_h or (scenario["duration_h"] if scenario else sc.default_duration_h)
    step = body.time_step_min or (scenario["time_step_min"] if scenario else sc.default_time_step_min)
    budget = sc.default_resource_budget if body.resource_budget is None else body.resource_budget
    if body.optimizer not in sc.supported_optimizers:
        raise HTTPException(422, f"optimizer '{body.optimizer}' is disabled")
    if params.network_size > sc.max_network_size or duration > sc.max_duration_h:
        raise HTTPException(422,
                            f"limits: network_size <= {sc.max_network_size}, duration <= {sc.max_duration_h} h")
    try:
        cfg = SimulationConfig(scenario_id=body.scenario_id, scenario_name=scenario["name"] if scenario else "Custom",
                               params=params, duration_h=duration, time_step_min=step, seed=body.seed,
                               resource_budget=budget, optimizer=body.optimizer)
    except ValueError as e:
        raise HTTPException(422, str(e)) from None
    active = ctx.repo.list_simulations(user_id=user["id"], status="QUEUED", page_size=200)["total"] + \
        ctx.repo.list_simulations(user_id=user["id"], status="RUNNING", page_size=200)["total"]
    if active >= sc.max_concurrent_jobs_per_user:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "too many simulations in progress")
    sim_id = new_id("sim")
    rec = {"id": sim_id, "user_id": user["id"], "scenario_id": body.scenario_id, "scenario_name": cfg.scenario_name,
           "status": "QUEUED", "created_at": now_iso(), "duration_h": duration, "resource_budget": budget,
           "optimization_method": None, "execution_env": ctx.settings.mode,
           "config": {"simulation": cfg.model_dump(mode="json"),
                      "system": {k: getattr(sc, k) for k in SNAPSHOT_KEYS}}}
    sim = ctx.repo.create_simulation(rec)
    try:
        ctx.dispatcher.submit(sim_id)
    except Exception as e:  # noqa: BLE001
        log.exception("dispatch failed")
        ctx.repo.update_simulation(sim_id, status="FAILED", error=f"dispatch failed: {type(e).__name__}")
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "could not start the simulation worker") from None
    ctx.audit(user["email"], "simulation.submit", sim_id, details={"scenario": cfg.scenario_name})
    return sim_out(sim)


@router.get("/history")
def history(status_: str | None = Query(None, alias="status"), scenario: str | None = None, sort: str = "-created_at",
            pg: tuple[int, int] = Depends(paging), user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    page = ctx.repo.list_simulations(user_id=user["id"], status=status_, scenario=scenario, page=pg[0],
                                     page_size=pg[1], sort=sort)
    page["items"] = [sim_out(s) for s in page["items"]]
    return page


@router.get("/{sim_id}")
def get_sim(sim_id: str, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    return sim_out(owned_or_admin(ctx, sim_id, user))


@router.get("/{sim_id}/results")
def results(sim_id: str, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    sim = owned_or_admin(ctx, sim_id, user)
    if sim["status"] != "COMPLETED":
        raise HTTPException(status.HTTP_409_CONFLICT, f"simulation is {sim['status']}")
    try:
        result = load_result(ctx.blobs, sim)
    except NotFound:
        raise HTTPException(status.HTTP_410_GONE, "stored result object is missing") from None
    return {"simulation": sim_out(sim), "result": result, "optimization": load_optimization(ctx.blobs, sim_id)}


@router.post("/{sim_id}/optimize")
def optimize(sim_id: str, body: OptimizeRequest, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    sim = owned_or_admin(ctx, sim_id, user)
    if sim["user_id"] != user["id"]:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "only the owner can run optimisations on a simulation")
    if sim["status"] != "COMPLETED":
        raise HTTPException(status.HTTP_409_CONFLICT, f"simulation is {sim['status']}")
    result = load_result(ctx.blobs, sim)
    high = sim["config"]["system"]["risk_high"]
    report, resid = run_optimizer(result, body.method, body.resource_budget, high)
    record_run(ctx.repo, sim, report)
    fallback = None
    if body.method == "milp" and resid is None and body.greedy_fallback:
        fb, fb_resid = run_optimizer(result, "greedy", body.resource_budget, high)
        fb["method"] = "greedy_fallback"
        fb["message"] = "Greedy FALLBACK because MILP did not return a solution."
        fallback = {**fb, "residual_risk": fb_resid}
    store = save_optimization(ctx.blobs, sim_id, report, resid, fallback)
    ctx.audit(user["email"], "simulation.optimize", sim_id, report["status"], {"method": body.method,
                                                                                "budget": body.resource_budget})
    return {"report": store["runs"][body.method], "fallback": fallback, "runs": store["runs"]}


EXPORTS = {
    "json": ("application/json", "summary.json"),
    "csv_timeseries": ("text/csv", "timeseries.csv"),
    "csv_risk": ("text/csv", "risk_analysis.csv"),
    "optimization": ("application/json", "optimization.json"),
    "pdf": ("application/pdf", "report.pdf"),
}


@router.get("/{sim_id}/export")
def export(sim_id: str, format: str = Query("json", pattern="^(json|csv_timeseries|csv_risk|optimization|pdf)$"),
           user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    sim = owned_or_admin(ctx, sim_id, user)
    if sim["status"] != "COMPLETED":
        raise HTTPException(status.HTTP_409_CONFLICT, f"simulation is {sim['status']}")
    try:
        result = load_result(ctx.blobs, sim)
    except NotFound:
        raise HTTPException(status.HTTP_410_GONE, "stored result object is missing") from None
    opt = load_optimization(ctx.blobs, sim_id)
    data = {"json": lambda: exporters.summary_json(sim, result, opt), "csv_timeseries": lambda: exporters.timeseries_csv(result),
            "csv_risk": lambda: exporters.risk_csv(result), "optimization": lambda: exporters.optimization_json(sim, opt),
            "pdf": lambda: exporters.pdf_report(sim, result, opt)}[format]()
    if format == "pdf":
        ctx.blobs.put_bytes(f"simulations/{sim_id}/report.pdf", data, "application/pdf")
    mime, name = EXPORTS[format]
    return Response(data, media_type=mime, headers={"Content-Disposition": f'attachment; filename="{sim_id}_{name}"'})


@router.delete("/{sim_id}", status_code=204)
def delete(sim_id: str, confirm: bool = False, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    sim = owned_or_admin(ctx, sim_id, user)
    if sim["user_id"] != user["id"] and not confirm:
        raise HTTPException(status.HTTP_428_PRECONDITION_REQUIRED, "admin deletion requires confirm=true")
    if sim["status"] in ACTIVE:
        raise HTTPException(status.HTTP_409_CONFLICT, "cannot delete a queued or running simulation")
    ctx.repo.delete_simulation(sim_id)
    ctx.blobs.delete_prefix(f"simulations/{sim_id}/")
    ctx.audit(user["email"], "simulation.delete", sim_id, details={"owner": sim["user_id"]})
