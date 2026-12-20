"""Simulation job execution, shared by the local thread pool and the AWS Lambda worker.

The same `execute_job` runs in both modes; only the storage backends differ.
"""
from __future__ import annotations

import json
import logging
import time

import numpy as np

from ..optimizer.model import build_problem, residual_risk, solve_baseline, solve_greedy, solve_milp
from ..risk.scoring import RiskThresholds, RiskWeights
from ..schemas.scenario import SimulationConfig
from ..simulation.engine import run_simulation, serialize
from ..storage.base import BlobStore, NotFound, Repository, now_iso

log = logging.getLogger("visim.jobs")

RESULT_KEY = "simulations/{sim_id}/result.json"
INPUTS_KEY = "simulations/{sim_id}/inputs.json"
OPT_KEY = "simulations/{sim_id}/optimization.json"


def thresholds_from(snapshot: dict) -> RiskThresholds:
    return RiskThresholds(v_safe_m=snapshot["v_safe_m"], v_min_m=snapshot["v_min_m"],
                          moderate=snapshot["risk_moderate"], high=snapshot["risk_high"],
                          critical=snapshot["risk_critical"])


def weights_from(snapshot: dict) -> RiskWeights:
    """Risk weights captured at submission; older runs without them use the code defaults."""
    if "risk_w_visibility" not in snapshot:
        return RiskWeights()
    return RiskWeights(visibility=snapshot["risk_w_visibility"], road=snapshot["risk_w_road"],
                       geometry=snapshot["risk_w_geometry"])


SNAPSHOT_KEYS = ("risk_moderate", "risk_high", "risk_critical", "v_safe_m", "v_min_m",
                 "risk_w_visibility", "risk_w_road", "risk_w_geometry")


def load_result(blobs: BlobStore, sim: dict) -> dict:
    if not sim.get("result_key"):
        raise NotFound("simulation has no stored result")
    return json.loads(blobs.get_bytes(sim["result_key"]))


def load_optimization(blobs: BlobStore, sim_id: str) -> dict:
    key = OPT_KEY.format(sim_id=sim_id)
    if not blobs.exists(key):
        return {"runs": {}}
    return json.loads(blobs.get_bytes(key))


def run_optimizer(result: dict, method: str, budget: float, high: float) -> tuple[dict, list | None]:
    """Runs one optimisation method on a stored simulation result. Never fabricates a solution."""
    risk = np.asarray(result["series"]["risk"], dtype=float)
    segs = result["network"]["segments"]
    cfg = result["config"]
    dt_h = cfg["time_step_min"] / 60.0
    period_steps = max(1, int(round(cfg["decision_period_min"] / cfg["time_step_min"])))
    prob = build_problem(risk, [s["length_m"] for s in segs], [s["speed_category"] for s in segs],
                         [s["segment_id"] for s in segs], dt_h, period_steps, budget, high_threshold=high)
    solver = {"none": solve_baseline, "greedy": solve_greedy, "milp": solve_milp}[method]
    x, report = solver(prob)
    report["interventions"] = [{"key": iv.key, "label": iv.label, "cost": iv.cost, "effectiveness": iv.effectiveness,
                                "capacity": iv.capacity, "min_duration_periods": iv.min_duration_periods,
                                "compatible_speeds": list(iv.compatible_speeds)} for iv in prob.interventions]
    resid = None if x is None else np.round(residual_risk(risk, x, prob, period_steps), 2).tolist()
    return report, resid


def save_optimization(blobs: BlobStore, sim_id: str, report: dict, resid: list | None,
                      fallback: dict | None = None) -> dict:
    store = load_optimization(blobs, sim_id)
    store.setdefault("runs", {})[report["method"]] = {**report, "residual_risk": resid, "updated_at": now_iso()}
    if fallback is not None:
        store["runs"]["greedy_fallback"] = fallback
    blobs.put_bytes(OPT_KEY.format(sim_id=sim_id), json.dumps(store).encode(), "application/json")
    return store


def record_run(repo: Repository, sim: dict, report: dict) -> None:
    repo.add_optimization_run({
        "simulation_id": sim["id"], "user_id": sim["user_id"], "method": report["method"], "status": report["status"],
        "budget": report.get("budget"), "resource_cost": report.get("resource_cost"),
        "baseline_exposure": report.get("baseline_exposure"), "exposure": report.get("exposure"),
        "improvement_pct": report.get("improvement_pct"), "computation_time_s": report.get("computation_time_s"),
    })


def best_exposure(store: dict) -> tuple[str | None, float | None]:
    runs = store.get("runs", {})
    for m in ("milp", "greedy"):
        r = runs.get(m)
        if r and r.get("status") in {"optimal", "feasible_time_limit", "completed"}:
            return m, r["exposure"]
    return None, None


def execute_job(repo: Repository, blobs: BlobStore, sim_id: str, execution_env: str) -> dict:
    sim = repo.get_simulation(sim_id)
    if sim is None:
        raise NotFound(sim_id)
    if sim["status"] != "QUEUED":
        log.info("job %s skipped: status %s", sim_id, sim["status"])
        return sim
    repo.update_simulation(sim_id, status="RUNNING", started_at=now_iso(), execution_env=execution_env)
    log.info(json.dumps({"event": "job_started", "simulation_id": sim_id, "env": execution_env}))
    if sim["config"].get("mode") == "route":
        return _run_route_job(repo, blobs, sim)
    t0 = time.perf_counter()
    try:
        th = thresholds_from(sim["config"]["system"])
        wt = weights_from(sim["config"]["system"])
        if sim["config"].get("mode") == "real":
            cfg, result = _run_real_job(repo, blobs, sim, th, wt)
        else:
            cfg = SimulationConfig(**sim["config"]["simulation"])
            out = run_simulation(cfg, th, wt)
            result = serialize(out, cfg, th)
        key = RESULT_KEY.format(sim_id=sim_id)
        blobs.put_bytes(key, json.dumps(result).encode(), "application/json")

        methods = {"none": ["none"], "greedy": ["none", "greedy"], "milp": ["none", "milp"],
                   "both": ["none", "greedy", "milp"]}[cfg.optimizer]
        store: dict = {"runs": {}}
        for m in methods:
            rep, resid = run_optimizer(result, m, cfg.resource_budget, th.high)
            store = save_optimization(blobs, sim_id, rep, resid)
            record_run(repo, sim, rep)
        method, best = best_exposure(store)
        summary = {**result["summary"],
                   "optimization": {m: {k: r.get(k) for k in ("status", "exposure", "improvement_pct", "resource_cost",
                                                              "computation_time_s")}
                                    for m, r in store["runs"].items()},
                   "total_runtime_s": round(time.perf_counter() - t0, 3)}
        sim = repo.update_simulation(sim_id, status="COMPLETED", completed_at=now_iso(), result_key=key,
                                     summary=summary,
                                     baseline_exposure=store["runs"]["none"]["baseline_exposure"],
                                     optimized_exposure=best, optimization_method=method)
        log.info(json.dumps({"event": "job_completed", "simulation_id": sim_id,
                             "runtime_s": summary["total_runtime_s"]}))
        return sim
    except Exception as e:  # noqa: BLE001 - every failure must be recorded, never swallowed
        log.exception("job %s failed", sim_id)
        from ..geo.providers import ProviderError
        if isinstance(e, ProviderError):
            safe = f"Data retrieval failed ({e.source}): {e.message[:300]}"
        else:
            safe = f"{type(e).__name__}: {str(e)[:300]}"
        return repo.update_simulation(sim_id, status="FAILED", completed_at=now_iso(), error=safe)


PROGRESS_KEY = "simulations/{sim_id}/progress.json"
ROUTE_KEY = "simulations/{sim_id}/route_{k}.json"


def _safe_error(e: Exception) -> str:
    from ..geo.providers import ProviderError
    if isinstance(e, ProviderError):
        return f"Data retrieval failed ({e.source}): {e.message[:300]}"
    if isinstance(e, ValueError):
        return str(e)[:400]
    return f"{type(e).__name__}: {str(e)[:300]}"


def _run_route_job(repo: Repository, blobs: BlobStore, sim: dict) -> dict:
    """Route analysis job. Progress is written after each real stage so the UI never shows
    a stage as done before it is."""
    from ..simulation.realworld import RealModelParams
    from ..simulation.route_analysis import STAGES, RouteAnalysisRequest, RouteSettings, analyze_routes

    sim_id = sim["id"]
    t0 = time.perf_counter()
    cfg = sim["config"]
    th = thresholds_from(cfg["system"])
    wt = weights_from(cfg["system"])
    state = {"stage": 0, "stages": STAGES, "detail": {}, "started_at": now_iso()}

    def progress(stage: int, detail: dict) -> None:
        state.update(stage=stage, detail={**state["detail"], **detail}, updated_at=now_iso())
        blobs.put_bytes(PROGRESS_KEY.format(sim_id=sim_id), json.dumps(state).encode(), "application/json")

    def cancelled() -> bool:
        cur = repo.get_simulation(sim_id)
        return bool(cur and cur["status"] == "CANCELLED")

    try:
        req = RouteAnalysisRequest(**cfg["request"])
        summary, fulls = analyze_routes(req, make_providers(repo, blobs), RealModelParams(**cfg["model"]),
                                        RouteSettings(**cfg["route_settings"]), th, wt, progress, cancelled)
        for k, full in enumerate(fulls):
            if full:
                blobs.put_bytes(ROUTE_KEY.format(sim_id=sim_id, k=k), json.dumps(full).encode(), "application/json")
        key = RESULT_KEY.format(sim_id=sim_id)
        blobs.put_bytes(key, json.dumps(summary).encode(), "application/json")
        if cancelled():
            return repo.get_simulation(sim_id)
        best = next(r for r in summary["routes"] if r["index"] == summary["recommended"])
        progress(6, {"done": True})
        out = repo.update_simulation(
            sim_id, status="COMPLETED", completed_at=now_iso(), result_key=key,
            summary={"kind": "route_analysis", "routes": len(summary["routes"]), "recommended": best["name"],
                     "recommended_level": best["overall_level"], "recommended_score": best["score"],
                     "departure_local": summary["departure_local"], "weather_mode": summary["weather_mode"],
                     "total_runtime_s": round(time.perf_counter() - t0, 3)})
        log.info(json.dumps({"event": "job_completed", "simulation_id": sim_id, "kind": "route_analysis"}))
        return out
    except InterruptedError:
        log.info("route job %s cancelled", sim_id)
        return repo.get_simulation(sim_id)
    except Exception as e:  # noqa: BLE001
        log.exception("route job %s failed", sim_id)
        state["failed"] = True
        try:
            blobs.put_bytes(PROGRESS_KEY.format(sim_id=sim_id), json.dumps(state).encode(), "application/json")
        except Exception:  # noqa: BLE001
            pass
        if cancelled():
            return repo.get_simulation(sim_id)
        return repo.update_simulation(sim_id, status="FAILED", completed_at=now_iso(), error=_safe_error(e))


def make_providers(repo: Repository, blobs: BlobStore):
    from ..geo.providers import DataCache, Providers

    return Providers(DataCache(blobs), record=repo.add_data_request)


def _run_real_job(repo: Repository, blobs: BlobStore, sim: dict, th, wt=None) -> tuple:
    """Real-world job. Inputs (raw provider responses) are snapshotted with the simulation so the
    run can be reproduced from exactly the data it used."""
    from ..simulation.realworld import RealWorldConfig, prepare_inputs, run_real

    cfg = RealWorldConfig(**sim["config"]["simulation"])
    key = INPUTS_KEY.format(sim_id=sim["id"])
    if blobs.exists(key):
        inputs = json.loads(blobs.get_bytes(key))
    else:
        inputs = prepare_inputs(cfg, make_providers(repo, blobs))
        blobs.put_bytes(key, json.dumps(inputs).encode(), "application/json")
    result = run_real(cfg, inputs, th, wt or RiskWeights())
    return cfg, result
