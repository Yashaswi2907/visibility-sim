"""Scenario endpoints. System scenarios are public when published; private ones belong to their owner."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status

from ..schemas.api import ScenarioIn, ScenarioPatch
from ..services.context import AppContext
from .deps import ctx_dep, current_user, require_user_role

router = APIRouter(tags=["scenarios"])


def visible_to(s: dict, user: dict) -> bool:
    if user["role"] == "ADMIN":
        return s["owner_id"] is None or s["owner_id"] == user["id"]
    return (s["owner_id"] is None and s["published"]) or s["owner_id"] == user["id"]


def scenario_out(s: dict) -> dict:
    return {**s, "kind": "system" if s["owner_id"] is None else "private"}


@router.get("/api/scenarios")
def list_scenarios(user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    return {"items": [scenario_out(s) for s in ctx.repo.list_scenarios() if visible_to(s, user)]}


@router.get("/api/scenarios/{scenario_id}")
def get_scenario(scenario_id: str, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    s = ctx.repo.get_scenario(scenario_id)
    if s is None or not visible_to(s, user):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "scenario not found")
    return scenario_out(s)


def _check_limits(ctx: AppContext, params_size: int, duration: float) -> None:
    sc = ctx.system_config()
    if params_size > sc.max_network_size:
        raise HTTPException(422, f"network_size exceeds maximum {sc.max_network_size}")
    if duration > sc.max_duration_h:
        raise HTTPException(422, f"duration exceeds maximum {sc.max_duration_h} h")


@router.post("/api/user/scenarios", status_code=201)
def create_private(body: ScenarioIn, user: dict = Depends(require_user_role), ctx: AppContext = Depends(ctx_dep)):
    _check_limits(ctx, body.params.network_size, body.duration_h)
    s = ctx.repo.create_scenario({**body.model_dump(mode="json"), "owner_id": user["id"], "is_builtin": False,
                                  "published": False})
    ctx.audit(user["email"], "scenario.create", s["id"])
    return scenario_out(s)


def _own(ctx: AppContext, scenario_id: str, user: dict) -> dict:
    s = ctx.repo.get_scenario(scenario_id)
    if s is None or s["owner_id"] != user["id"]:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "scenario not found")
    return s


@router.patch("/api/user/scenarios/{scenario_id}")
def update_private(scenario_id: str, body: ScenarioPatch, user: dict = Depends(require_user_role),
                   ctx: AppContext = Depends(ctx_dep)):
    s = _own(ctx, scenario_id, user)
    patch = body.model_dump(mode="json", exclude_none=True)
    _check_limits(ctx, (body.params.network_size if body.params else s["params"]["network_size"]),
                  patch.get("duration_h", s["duration_h"]))
    s = ctx.repo.update_scenario(scenario_id, **patch)
    ctx.audit(user["email"], "scenario.update", scenario_id)
    return scenario_out(s)


@router.delete("/api/user/scenarios/{scenario_id}", status_code=204)
def delete_private(scenario_id: str, user: dict = Depends(require_user_role), ctx: AppContext = Depends(ctx_dep)):
    _own(ctx, scenario_id, user)
    ctx.repo.delete_scenario(scenario_id)
    ctx.audit(user["email"], "scenario.delete", scenario_id)
