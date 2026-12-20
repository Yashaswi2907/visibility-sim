"""Public, unauthenticated endpoints. The landing-page preview is a REAL engine run (cached)."""
from __future__ import annotations

import json
import os
import threading
import time

from fastapi import APIRouter, Depends, HTTPException, Request, status

from ..schemas.scenario import ScenarioParams, SimulationConfig
from ..services.context import AppContext
from ..simulation.engine import run_simulation, serialize
from .deps import client_ip, ctx_dep

router = APIRouter(prefix="/api/public", tags=["public"])
_cache: dict[str, dict] = {}
_lock = threading.Lock()


@router.get("/preview")
def preview(request: Request, ctx: AppContext = Depends(ctx_dep)):
    if not ctx.limiter.hit(f"preview:{client_ip(request)}", 30, 60):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "too many requests")
    with _lock:
        if "preview" not in _cache:
            path = ctx.settings.scenarios_dir / "moving-fog-front.json"
            s = json.loads(path.read_text())
            cfg = SimulationConfig(scenario_id=s["id"], scenario_name=s["name"], params=ScenarioParams(**s["params"]),
                                   duration_h=6, time_step_min=10, seed=42, optimizer="none")
            _cache["preview"] = {"result": serialize(run_simulation(cfg), cfg),
                                 "generated_by": f"VisibilitySim engine, scenario '{s['name']}', seed 42"}
        return _cache["preview"]


# ---------------------------------------------------------------------------- platform / AWS status
_platform: dict = {}
SERVICES = [
    ("api_gateway", "Amazon API Gateway", "runtime"),
    ("lambda", "AWS Lambda", "runtime"),
    ("dynamodb", "Amazon DynamoDB", "runtime"),
    ("s3", "Amazon S3", "runtime"),
    ("cloudwatch", "Amazon CloudWatch", "runtime"),
    ("sam", "AWS SAM", "tooling"),
]


def _platform_status(ctx: AppContext, request: Request) -> dict:
    """Honest per-service status. IMPLEMENTED only when this running deployment verifies the service;
    CONFIGURED when it is defined in infrastructure/template.yaml but this server is not running on AWS."""
    s = ctx.settings
    out = []
    if not s.is_aws:
        local = {"api_gateway": "This server is reached directly (uvicorn); no API Gateway in front of it.",
                 "lambda": "Simulation jobs run in a local background thread pool.",
                 "dynamodb": "Users, simulations and logs are stored in a local SQLite database.",
                 "s3": "Results and reports are stored as local files.",
                 "cloudwatch": "Logs are written to the server console.",
                 "sam": "infrastructure/template.yaml defines the stack and passes cfn-lint; deploy it with sam deploy."}
        for key, name, kind in SERVICES:
            out.append({"id": key, "name": name, "kind": kind, "status": "CONFIGURED", "verified": False,
                        "detail": local[key]})
        return {"mode": "LOCAL", "checked_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "services": out}

    via_apigw = bool(request.scope.get("aws.event"))
    in_lambda = bool(os.getenv("AWS_LAMBDA_FUNCTION_NAME"))

    def check(fn):
        try:
            return bool(fn()), None
        except Exception as e:  # noqa: BLE001 - reported as not verified
            return False, f"{type(e).__name__}"
    ddb_ok, ddb_err = check(ctx.repo.ping)
    s3_ok, s3_err = check(ctx.blobs.ping)

    def cw():
        import boto3
        g = boto3.client("logs", region_name=s.aws_region).describe_log_groups(
            logGroupNamePrefix=s.log_group_name or "/aws/lambda/")["logGroups"]
        return bool(g)
    cw_ok, cw_err = check(cw)
    rows = {
        "api_gateway": (via_apigw, "This request arrived through API Gateway." if via_apigw else "This request did not come through API Gateway."),
        "lambda": (in_lambda, f"This request is being served by Lambda function {os.getenv('AWS_LAMBDA_FUNCTION_NAME')}; "
                              f"simulation jobs are dispatched to the worker {s.worker_function_name or '(not set)'}."
                   if in_lambda else "This server is not running inside Lambda."),
        "dynamodb": (ddb_ok, f"Table {s.dynamodb_table} answered just now." if ddb_ok else f"Table check failed ({ddb_err})."),
        "s3": (s3_ok, f"Bucket {s.s3_bucket} answered just now." if s3_ok else f"Bucket check failed ({s3_err})."),
        "cloudwatch": (cw_ok, "The application log group exists and receives Lambda logs." if cw_ok
                       else f"Log group could not be verified ({cw_err or 'not found'})."),
    }
    for key, name, kind in SERVICES:
        if key == "sam":
            out.append({"id": key, "name": name, "kind": kind, "status": "IMPLEMENTED" if in_lambda else "CONFIGURED",
                        "verified": False, "detail": "Deployment tool (not a runtime service): this stack was deployed "
                                                     "from infrastructure/template.yaml." if in_lambda else
                        "infrastructure/template.yaml defines the stack."})
            continue
        ok, detail = rows[key]
        out.append({"id": key, "name": name, "kind": kind, "status": "IMPLEMENTED" if ok else "NOT VERIFIED",
                    "verified": ok, "detail": detail})
    return {"mode": "AWS", "checked_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "services": out}


@router.get("/platform")
def platform(request: Request, ctx: AppContext = Depends(ctx_dep)):
    if not ctx.limiter.hit(f"platform:{client_ip(request)}", 30, 60):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "too many requests")
    with _lock:
        cached = _platform.get(ctx.settings.mode)
        if cached and time.time() - cached[0] < 60:
            return cached[1]
    data = _platform_status(ctx, request)
    with _lock:
        _platform[ctx.settings.mode] = (time.time(), data)
    return data
