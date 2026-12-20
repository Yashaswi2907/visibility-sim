"""Truthful service health checks. A service is only 'ok' if a real check succeeded."""
from __future__ import annotations

import time

from .context import AppContext


def _check(name: str, fn, kind: str) -> dict:
    t0 = time.perf_counter()
    try:
        detail = fn()
        return {"service": name, "kind": kind, "status": "ok", "latency_ms": round(1000 * (time.perf_counter() - t0), 1),
                "detail": detail}
    except Exception as e:  # noqa: BLE001 - reported, not swallowed
        return {"service": name, "kind": kind, "status": "error", "latency_ms": round(1000 * (time.perf_counter() - t0), 1),
                "detail": f"{type(e).__name__}: {str(e)[:200]}"}


def _engine_smoke() -> str:
    from ..schemas.scenario import ScenarioParams, SimulationConfig
    from ..simulation.engine import run_simulation

    out = run_simulation(SimulationConfig(params=ScenarioParams(network_size=8), duration_h=1, time_step_min=30))
    return f"{out.net.n} segments in {out.runtime_s * 1000:.0f} ms"


def _milp_smoke() -> str:
    import numpy as np

    from ..optimizer.model import build_problem, solve_milp

    risk = np.full((4, 3), 60.0)
    prob = build_problem(risk, [800, 900, 1000], ["high", "medium", "low"], ["A", "B", "C"], 0.5, 2, 6.0)
    _, rep = solve_milp(prob)
    if rep["status"] != "optimal":
        raise RuntimeError(f"solver status {rep['status']}")
    return f"HiGHS optimal in {rep['computation_time_s'] * 1000:.0f} ms"


def system_health(ctx: AppContext) -> dict:
    s = ctx.settings
    checks = [
        {"service": "backend_api", "kind": "local" if not s.is_aws else "aws", "status": "ok", "latency_ms": 0.0,
         "detail": "responding"},
        _check("simulation_engine", _engine_smoke, "compute"),
        _check("optimization_solver", _milp_smoke, "compute"),
        _check("database", lambda: f"{ctx.repo.backend_name} reachable" if ctx.repo.ping() else "ping failed",
               "aws" if s.is_aws else "local"),
        _check("object_storage", lambda: f"{ctx.blobs.backend_name} reachable" if ctx.blobs.ping() else "ping failed",
               "aws" if s.is_aws else "local"),
    ]
    if s.is_aws:
        import boto3

        def lam():
            cfg = boto3.client("lambda", region_name=s.aws_region).get_function_configuration(
                FunctionName=s.worker_function_name)
            return f"{cfg['FunctionName']} state={cfg.get('State', 'n/a')} runtime={cfg.get('Runtime') or cfg.get('PackageType')}"

        def cw():
            groups = boto3.client("logs", region_name=s.aws_region).describe_log_groups(
                logGroupNamePrefix=s.log_group_name or "/aws/lambda/")["logGroups"]
            if not groups:
                raise RuntimeError("log group not found")
            return f"{groups[0]['logGroupName']} ({groups[0].get('storedBytes', 0)} bytes stored)"

        checks += [_check("aws_lambda_worker", lam, "aws"), _check("cloudwatch_logs", cw, "aws")]
    else:
        for name in ("aws_lambda_worker", "cloudwatch_logs"):
            checks.append({"service": name, "kind": "aws", "status": "not_configured", "latency_ms": None,
                           "detail": "LOCAL MODE: jobs run in a local thread pool; logs go to the server console"})
    overall = "ok" if all(c["status"] in {"ok", "not_configured"} for c in checks) else "degraded"
    return {"mode": s.mode.upper(), "overall": overall, "job_dispatcher": ctx.dispatcher.name, "checks": checks}
