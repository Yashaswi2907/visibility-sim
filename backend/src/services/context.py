"""Application context: wires settings to concrete storage and job-dispatch backends."""
from __future__ import annotations

import json
import logging
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass

from ..auth.security import RateLimiter
from ..config import Settings
from ..schemas.api import SystemConfig
from ..storage.base import BlobStore, Repository
from .jobs import execute_job

log = logging.getLogger("visim.context")


class LocalDispatcher:
    name = "local-threadpool"

    def __init__(self, repo: Repository, blobs: BlobStore, workers: int = 2):
        self.repo, self.blobs = repo, blobs
        self.pool = ThreadPoolExecutor(max_workers=workers, thread_name_prefix="visim-job")

    def submit(self, sim_id: str) -> None:
        self.pool.submit(execute_job, self.repo, self.blobs, sim_id, "local")

    def shutdown(self) -> None:
        self.pool.shutdown(wait=True)


class LambdaDispatcher:
    """Invokes the worker Lambda asynchronously (InvocationType=Event)."""
    name = "aws-lambda"

    def __init__(self, function_name: str, region: str | None):
        import boto3

        self.fn = function_name
        self.client = boto3.client("lambda", region_name=region)

    def submit(self, sim_id: str) -> None:
        r = self.client.invoke(FunctionName=self.fn, InvocationType="Event",
                               Payload=json.dumps({"simulation_id": sim_id}).encode())
        if r.get("StatusCode") != 202:
            raise RuntimeError(f"Lambda async invoke returned {r.get('StatusCode')}")

    def shutdown(self) -> None:
        pass


@dataclass
class AppContext:
    settings: Settings
    repo: Repository
    blobs: BlobStore
    dispatcher: LocalDispatcher | LambdaDispatcher
    limiter: RateLimiter

    def system_config(self) -> SystemConfig:
        raw = self.repo.get_config()
        return SystemConfig(**raw) if raw else SystemConfig()

    def audit(self, actor: str | None, action: str, target: str | None = None, result: str = "success",
              details: dict | None = None) -> None:
        self.repo.add_audit(actor, action, target, result, details)
        log.info(json.dumps({"event": "audit", "actor": actor, "action": action, "target": target, "result": result}))


def build_context(settings: Settings, dispatcher_override=None) -> AppContext:
    if settings.is_aws:
        from ..storage.blobs import S3BlobStore
        from ..storage.dynamo_repo import DynamoRepository

        missing = [n for n, v in (("VISIM_DYNAMODB_TABLE", settings.dynamodb_table), ("VISIM_S3_BUCKET", settings.s3_bucket),
                                  ("VISIM_WORKER_FUNCTION", settings.worker_function_name)) if not v]
        if missing:
            raise RuntimeError(f"aws mode requires: {', '.join(missing)}")
        repo = DynamoRepository(settings.dynamodb_table, settings.aws_region)
        blobs = S3BlobStore(settings.s3_bucket, settings.aws_region)
        disp = dispatcher_override or LambdaDispatcher(settings.worker_function_name, settings.aws_region)
    else:
        from ..storage.blobs import LocalBlobStore
        from ..storage.sqlite_repo import SQLiteRepository

        repo = SQLiteRepository(settings.sqlite_path)
        blobs = LocalBlobStore(settings.data_dir / "blobs")
        disp = dispatcher_override or LocalDispatcher(repo, blobs)
    return AppContext(settings, repo, blobs, disp, RateLimiter())


def seed_builtin_scenarios(ctx: AppContext) -> int:
    """Insert the JSON built-in scenarios that are not yet present. Returns how many were added."""
    added = 0
    for f in sorted(ctx.settings.scenarios_dir.glob("*.json")):
        s = json.loads(f.read_text())
        if ctx.repo.get_scenario(s["id"]) is None:
            ctx.repo.create_scenario({"id": s["id"], "owner_id": None, "name": s["name"], "description": s["description"],
                                      "params": s["params"], "duration_h": s["duration_h"],
                                      "time_step_min": s["time_step_min"], "is_builtin": True, "published": True})
            added += 1
    if ctx.repo.get_config() is None:
        ctx.repo.set_config(SystemConfig().model_dump())
    return added
