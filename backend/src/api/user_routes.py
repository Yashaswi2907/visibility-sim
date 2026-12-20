from __future__ import annotations

from fastapi import APIRouter, Depends

from ..schemas.api import ProfilePatch
from ..services.context import AppContext
from .deps import ctx_dep, public_user, require_user_role

router = APIRouter(prefix="/api/user", tags=["user"])


@router.get("/dashboard")
def dashboard(user: dict = Depends(require_user_role), ctx: AppContext = Depends(ctx_dep)):
    sims = ctx.repo.list_simulations(user_id=user["id"], page_size=10_000)["items"]
    done = [s for s in sims if s["status"] == "COMPLETED" and s.get("summary")]
    highest = max(done, key=lambda s: s["summary"]["max_risk"], default=None)
    runs = [r for r in ctx.repo.list_optimization_runs() if r["user_id"] == user["id"] and r["method"] != "none"]
    latest = runs[-1] if runs else None
    return {
        "total_simulations": len(sims),
        "completed_simulations": len(done),
        "failed_simulations": sum(1 for s in sims if s["status"] == "FAILED"),
        "running_simulations": sum(1 for s in sims if s["status"] in {"QUEUED", "RUNNING"}),
        "most_recent": sims[0] if sims else None,
        "highest_risk": None if highest is None else {"simulation_id": highest["id"], "scenario": highest["scenario_name"],
                                                      "max_risk": highest["summary"]["max_risk"]},
        "average_modelled_visibility_m": (round(sum(s["summary"]["mean_visibility_m"] for s in done) / len(done), 1)
                                          if done else None),
        "latest_optimization": latest,
        "recent_activity": [{k: s.get(k) for k in ("id", "scenario_name", "status", "created_at", "completed_at")}
                            for s in sims[:6]],
    }


@router.get("/profile")
def profile(user: dict = Depends(require_user_role)):
    return public_user(user)


@router.patch("/profile")
def update_profile(body: ProfilePatch, user: dict = Depends(require_user_role), ctx: AppContext = Depends(ctx_dep)):
    u = ctx.repo.update_user(user["id"], name=body.name.strip())
    ctx.audit(user["email"], "user.profile_update", user["id"])
    return public_user(u)
