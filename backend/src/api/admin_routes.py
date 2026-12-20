from __future__ import annotations

from collections import Counter, defaultdict

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import ValidationError

from ..schemas.api import AdminScenarioIn, AdminScenarioPatch, ConfigPatch, RolePatch, StatusPatch, SystemConfig
from ..services.context import AppContext
from ..services.health import system_health
from ..storage.base import now_iso
from .deps import ctx_dep, paging, public_user, require_admin
from .scenario_routes import scenario_out
from .simulation_routes import sim_out

router = APIRouter(prefix="/api/admin", tags=["admin"])


# ---------------------------------------------------------------- dashboard
@router.get("/dashboard")
def dashboard(admin: dict = Depends(require_admin), ctx: AppContext = Depends(ctx_dep)):
    sims = ctx.repo.all_simulations()
    st = Counter(s["status"] for s in sims)
    runs = ctx.repo.list_optimization_runs()
    try:
        usage = ctx.blobs.usage_bytes()
    except Exception:  # noqa: BLE001
        usage = None
    return {
        "users": ctx.repo.count_users(),
        "simulations": {"total": len(sims), "completed": st.get("COMPLETED", 0), "failed": st.get("FAILED", 0),
                        "running": st.get("RUNNING", 0), "queued": st.get("QUEUED", 0),
                        "cancelled": st.get("CANCELLED", 0)},
        "optimization_runs": len([r for r in runs if r["method"] != "none"]),
        "by_kind": dict(Counter((s.get("config") or {}).get("mode") or "synthetic" for s in sims)),
        "route_analyses": sum(1 for s in sims if (s.get("config") or {}).get("mode") == "route"),
        "recent_failures": [{"id": s["id"], "name": s["scenario_name"], "error": s.get("error"), "created_at": s["created_at"]}
                            for s in sorted(sims, key=lambda x: x["created_at"], reverse=True) if s["status"] == "FAILED"][:8],
        "recent_activity": ctx.repo.list_audit(None, None, 1, 8)["items"],
        "storage_bytes": usage,
        "mode": ctx.settings.mode.upper(),
    }


# ---------------------------------------------------------------- users
@router.get("/users")
def users(search: str | None = None, role: str | None = Query(None, pattern="^(USER|ADMIN)$"),
          pg: tuple[int, int] = Depends(paging), admin: dict = Depends(require_admin), ctx: AppContext = Depends(ctx_dep)):
    page = ctx.repo.list_users(search, role, *pg)
    sims = ctx.repo.all_simulations()
    counts = Counter(s["user_id"] for s in sims)
    page["items"] = [{**public_user(u), "simulation_count": counts.get(u["id"], 0)} for u in page["items"]]
    return page


def _user(ctx: AppContext, user_id: str) -> dict:
    u = ctx.repo.get_user(user_id)
    if u is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "user not found")
    return u


@router.get("/users/{user_id}")
def user_detail(user_id: str, admin: dict = Depends(require_admin), ctx: AppContext = Depends(ctx_dep)):
    u = _user(ctx, user_id)
    sims = ctx.repo.list_simulations(user_id=user_id, page_size=200)["items"]
    st = Counter(s["status"] for s in sims)
    return {"user": public_user(u), "simulation_stats": dict(st), "simulations": [sim_out(s) for s in sims[:25]],
            "private_scenarios": sum(1 for s in ctx.repo.list_scenarios() if s["owner_id"] == user_id)}


def _guard_last_admin(ctx: AppContext, target: dict, removing: bool) -> None:
    if removing and target["role"] == "ADMIN" and target["is_active"] and ctx.repo.count_users()["active_admins"] <= 1:
        raise HTTPException(status.HTTP_409_CONFLICT, "cannot remove the final active administrator")


@router.patch("/users/{user_id}/status")
def set_status(user_id: str, body: StatusPatch, admin: dict = Depends(require_admin), ctx: AppContext = Depends(ctx_dep)):
    u = _user(ctx, user_id)
    _guard_last_admin(ctx, u, removing=not body.is_active)
    fields = {"is_active": body.is_active}
    if not body.is_active:
        fields["token_version"] = u["token_version"] + 1  # end existing sessions
    u = ctx.repo.update_user(user_id, **fields)
    ctx.audit(admin["email"], "admin.user_status", user_id, details={"is_active": body.is_active})
    return public_user(u)


@router.patch("/users/{user_id}/role")
def set_role(user_id: str, body: RolePatch, admin: dict = Depends(require_admin), ctx: AppContext = Depends(ctx_dep)):
    u = _user(ctx, user_id)
    if u["role"] == body.role:
        return public_user(u)
    _guard_last_admin(ctx, u, removing=body.role != "ADMIN")
    u = ctx.repo.update_user(user_id, role=body.role, token_version=u["token_version"] + 1)
    ctx.audit(admin["email"], "admin.role_change", user_id, details={"new_role": body.role})
    return public_user(u)


@router.post("/users/{user_id}/reset-password")
def reset_password(user_id: str, admin: dict = Depends(require_admin), ctx: AppContext = Depends(ctx_dep)):
    """Issue a one-time temporary password (shown once to the admin, never stored or logged in plain text).
    All of the user's sessions end; they should change it after signing in."""
    import secrets
    import string
    u = _user(ctx, user_id)
    alphabet = string.ascii_letters + string.digits
    while True:
        temp = "".join(secrets.choice(alphabet) for _ in range(14))
        if any(c.islower() for c in temp) and any(c.isupper() for c in temp) and any(c.isdigit() for c in temp):
            break
    from ..auth.security import hash_password
    u = ctx.repo.update_user(user_id, password_hash=hash_password(temp), password_set=True, token_version=u["token_version"] + 1)
    ctx.audit(admin["email"], "admin.password_reset", user_id)
    return {"user": public_user(u), "temporary_password": temp}


# ---------------------------------------------------------------- simulations
@router.get("/simulations")
def simulations(status_: str | None = Query(None, alias="status"), user_id: str | None = None,
                scenario: str | None = None, search: str | None = None, sort: str = "-created_at",
                pg: tuple[int, int] = Depends(paging), admin: dict = Depends(require_admin),
                ctx: AppContext = Depends(ctx_dep)):
    page = ctx.repo.list_simulations(user_id=user_id, status=status_, scenario=scenario, search=search,
                                     page=pg[0], page_size=pg[1], sort=sort)
    emails: dict[str, str] = {}
    items = []
    for s in page["items"]:
        if s["user_id"] not in emails:
            u = ctx.repo.get_user(s["user_id"])
            emails[s["user_id"]] = u["email"] if u else "(deleted)"
        items.append({**sim_out(s), "user_email": emails[s["user_id"]]})
    page["items"] = items
    return page


@router.post("/simulations/{sim_id}/cancel")
def cancel(sim_id: str, admin: dict = Depends(require_admin), ctx: AppContext = Depends(ctx_dep)):
    s = ctx.repo.get_simulation(sim_id)
    if s is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "simulation not found")
    if s["status"] != "QUEUED":
        raise HTTPException(status.HTTP_409_CONFLICT, f"only QUEUED jobs can be cancelled (status {s['status']})")
    s = ctx.repo.update_simulation(sim_id, status="CANCELLED", completed_at=now_iso(), error="cancelled by administrator")
    ctx.audit(admin["email"], "admin.simulation_cancel", sim_id)
    return sim_out(s)


# ---------------------------------------------------------------- scenarios
@router.get("/scenarios")
def scenarios(admin: dict = Depends(require_admin), ctx: AppContext = Depends(ctx_dep)):
    all_ = ctx.repo.list_scenarios()
    return {"items": [scenario_out(s) for s in all_ if s["owner_id"] is None],
            "private_scenario_count": sum(1 for s in all_ if s["owner_id"] is not None)}


def _system_scenario(ctx: AppContext, sid: str) -> dict:
    s = ctx.repo.get_scenario(sid)
    if s is None or s["owner_id"] is not None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "system scenario not found")
    return s


@router.post("/scenarios", status_code=201)
def create_scenario(body: AdminScenarioIn, admin: dict = Depends(require_admin), ctx: AppContext = Depends(ctx_dep)):
    s = ctx.repo.create_scenario({**body.model_dump(mode="json"), "owner_id": None, "is_builtin": False})
    ctx.audit(admin["email"], "admin.scenario_create", s["id"], details={"published": body.published})
    return scenario_out(s)


@router.patch("/scenarios/{sid}")
def update_scenario(sid: str, body: AdminScenarioPatch, admin: dict = Depends(require_admin),
                    ctx: AppContext = Depends(ctx_dep)):
    before = _system_scenario(ctx, sid)
    patch = body.model_dump(mode="json", exclude_none=True)
    s = ctx.repo.update_scenario(sid, **patch)
    if "published" in patch and patch["published"] != before["published"]:
        ctx.audit(admin["email"], "admin.scenario_publish" if patch["published"] else "admin.scenario_unpublish", sid)
    if set(patch) - {"published"}:
        ctx.audit(admin["email"], "admin.scenario_update", sid, details={"fields": sorted(set(patch) - {"published"})})
    return scenario_out(s)


@router.delete("/scenarios/{sid}", status_code=204)
def delete_scenario(sid: str, confirm: bool = False, admin: dict = Depends(require_admin),
                    ctx: AppContext = Depends(ctx_dep)):
    s = _system_scenario(ctx, sid)
    if s["is_builtin"]:
        raise HTTPException(status.HTTP_409_CONFLICT, "built-in scenarios cannot be deleted; unpublish instead")
    if not confirm:
        raise HTTPException(status.HTTP_428_PRECONDITION_REQUIRED, "deletion requires confirm=true")
    ctx.repo.delete_scenario(sid)
    ctx.audit(admin["email"], "admin.scenario_delete", sid)


# ---------------------------------------------------------------- analytics / optimisation
@router.get("/analytics")
def analytics(admin: dict = Depends(require_admin), ctx: AppContext = Depends(ctx_dep)):
    sims = ctx.repo.all_simulations()
    by_day: dict[str, Counter] = defaultdict(Counter)
    for s in sims:
        by_day[s["created_at"][:10]][s["status"]] += 1
    finished = [s for s in sims if s["status"] in {"COMPLETED", "FAILED"}]
    risk = Counter()
    for s in sims:
        if s["status"] == "COMPLETED" and s.get("summary"):
            risk.update(s["summary"].get("peak_category_counts", {}))
    runs = [r for r in ctx.repo.list_optimization_runs() if r["method"] != "none"]
    return {
        "volume_by_day": [{"date": d, "total": sum(c.values()), **dict(c)} for d, c in sorted(by_day.items())],
        "completion_rate_pct": (round(100 * sum(s["status"] == "COMPLETED" for s in finished) / len(finished), 2)
                                if finished else None),
        "scenario_popularity": [{"scenario": k, "count": v} for k, v in Counter(s["scenario_name"] for s in sims).most_common()],
        "optimization_method_usage": [{"method": k, "count": v} for k, v in Counter(r["method"] for r in runs).most_common()],
        "peak_risk_category_distribution": [{"category": c, "segments": risk.get(c, 0)}
                                            for c in ("Low", "Moderate", "High", "Critical")],
        "failures": [{k: s.get(k) for k in ("id", "scenario_name", "created_at", "error")}
                     for s in sims if s["status"] == "FAILED"][-20:],
    }


@router.get("/optimization")
def optimization(admin: dict = Depends(require_admin), ctx: AppContext = Depends(ctx_dep)):
    runs = [r for r in ctx.repo.list_optimization_runs() if r["method"] != "none"]

    def stats(rs: list[dict]) -> dict:
        ok = [r for r in rs if r["status"] in {"optimal", "completed", "feasible_time_limit"}]
        util = [100 * r["resource_cost"] / r["budget"] for r in ok if r.get("budget")]
        return {"runs": len(rs), "succeeded": len(ok), "failed": len(rs) - len(ok),
                "avg_runtime_s": round(sum(r["computation_time_s"] or 0 for r in rs) / len(rs), 4) if rs else None,
                "avg_utilization_pct": round(sum(util) / len(util), 2) if util else None,
                "avg_baseline_exposure": round(sum(r["baseline_exposure"] for r in ok) / len(ok), 2) if ok else None,
                "avg_optimized_exposure": round(sum(r["exposure"] for r in ok) / len(ok), 2) if ok else None,
                "avg_improvement_pct": round(sum(r["improvement_pct"] for r in ok) / len(ok), 3) if ok else None}

    return {"total": stats(runs), "greedy": stats([r for r in runs if r["method"] == "greedy"]),
            "milp": stats([r for r in runs if r["method"] == "milp"]), "recent": runs[-25:][::-1]}


# ---------------------------------------------------------------- health / config / audit / profile
@router.get("/system-health")
def health(admin: dict = Depends(require_admin), ctx: AppContext = Depends(ctx_dep)):
    return system_health(ctx)


@router.get("/configuration")
def get_config(admin: dict = Depends(require_admin), ctx: AppContext = Depends(ctx_dep)):
    return {"values": ctx.system_config().model_dump(), "schema": SystemConfig.model_json_schema()}


@router.patch("/configuration")
def patch_config(body: ConfigPatch, admin: dict = Depends(require_admin), ctx: AppContext = Depends(ctx_dep)):
    current = ctx.system_config().model_dump()
    try:
        new = SystemConfig(**{**current, **body.values})
    except ValidationError as e:
        ctx.audit(admin["email"], "admin.config_change", "system", "failure", {"keys": sorted(body.values)})
        raise HTTPException(422, e.errors(include_url=False, include_context=False)) from None
    if new.default_scenario_id and ctx.repo.get_scenario(new.default_scenario_id) is None:
        raise HTTPException(422, "default_scenario_id does not exist")
    newd = new.model_dump()
    changes = {k: {"from": current[k], "to": newd[k]} for k in newd if current[k] != newd[k]}
    ctx.repo.set_config(newd)
    ctx.audit(admin["email"], "admin.config_change", "system", details={"changes": changes})
    return {"values": newd, "changes": changes}


@router.get("/audit-logs")
def audit_logs(action: str | None = None, actor: str | None = None, pg: tuple[int, int] = Depends(paging),
               admin: dict = Depends(require_admin), ctx: AppContext = Depends(ctx_dep)):
    return ctx.repo.list_audit(action, actor, *pg)


@router.get("/profile")
def admin_profile(admin: dict = Depends(require_admin)):
    return public_user(admin)


@router.get("/model-info")
def model_info(admin: dict = Depends(require_admin), ctx: AppContext = Depends(ctx_dep)):
    """Everything the engines use, with where each value comes from (configurable vs fixed in code)."""
    from ..geo.regions import DEFAULT_CLASSES, MAX_REGION_KM2, ROAD_CLASSES
    from ..optimizer import model as om
    from ..risk import visibility as vm
    from ..risk.scoring import RiskWeights
    from ..schemas.scenario import ScenarioParams
    from ..simulation.realworld import FORECAST_HORIZON_H, REDUCE_ORDER, RealModelParams

    sc = ctx.system_config()
    return {
        "configurable": sc.model_dump(),
        "visibility": {"formula": "V = 3.912 / beta,  beta = beta_clear + k_f * F  (Koschmieder)",
                       "koschmieder": vm.KOSCHMIEDER, "clear_air_visibility_m": vm.V_CLEAR_M,
                       "dense_fog_visibility_m": vm.V_DENSE_M, "beta_clear_per_m": vm.BETA_CLEAR,
                       "k_fog_per_m": vm.K_FOG, "source": "fixed in backend/src/risk/visibility.py"},
        "risk": {"weights_in_use": {"visibility": sc.risk_w_visibility, "road": sc.risk_w_road,
                                    "geometry": sc.risk_w_geometry},
                 "code_defaults": RiskWeights().__dict__,
                 "thresholds": {"moderate": sc.risk_moderate, "high": sc.risk_high, "critical": sc.risk_critical,
                                "v_safe_m": sc.v_safe_m, "v_min_m": sc.v_min_m},
                 "formula": "R = 100 * (w_vis * H_vis + w_road * H_road + w_geom * H_geom)"},
        "fog_real_world": {"defaults_for_simple_flow": {k: getattr(sc, k) for k in sc.model_dump() if k.startswith("fog_")},
                           "code_defaults": RealModelParams().model_dump()},
        "fog_synthetic": {"scenario_parameter_defaults": ScenarioParams().model_dump()},
        "road_network": {"all_classes": ROAD_CLASSES, "workspace_default_classes": DEFAULT_CLASSES,
                         "simple_flow_classes": sc.check_road_classes, "auto_reduce_order": REDUCE_ORDER,
                         "max_region_km2": MAX_REGION_KM2, "max_segments": 600},
        "weather": {"forecast_horizon_h": FORECAST_HORIZON_H},
        "optimizer": {"description": om.__doc__,
                      "interventions": [iv.__dict__ for iv in om.DEFAULT_INTERVENTIONS],
                      "problem_defaults": {"max_per_period": 10, "eff_max": 0.75, "cost_penalty": 0.5,
                                           "switch_penalty": 1.0},
                      "solver": "scipy.optimize.milp (HiGHS); greedy = benefit/cost ranking"},
    }
