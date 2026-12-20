"""AWS Lambda worker: runs one simulation job end to end.

Invoked asynchronously by the API Lambda with {"simulation_id": "..."}.
Uses exactly the same engine and job code as local mode; only storage differs.
"""
from __future__ import annotations

import json
import logging

from .config import load_settings
from .services.jobs import execute_job
from .storage.blobs import S3BlobStore
from .storage.dynamo_repo import DynamoRepository

log = logging.getLogger("visim.worker")
log.setLevel(logging.INFO)

_settings = None
_repo = None
_blobs = None


def _init():
    global _settings, _repo, _blobs
    if _repo is None:
        _settings = load_settings()
        _repo = DynamoRepository(_settings.dynamodb_table, _settings.aws_region)
        _blobs = S3BlobStore(_settings.s3_bucket, _settings.aws_region)


def handler(event, context):
    _init()
    sim_id = event.get("simulation_id") if isinstance(event, dict) else None
    if not sim_id:
        log.error("worker invoked without simulation_id: %s", json.dumps(event)[:500])
        return {"ok": False, "error": "missing simulation_id"}
    req = getattr(context, "aws_request_id", "local")
    log.info(json.dumps({"event": "worker_invoked", "simulation_id": sim_id, "aws_request_id": req}))
    sim = execute_job(_repo, _blobs, sim_id, "aws")
    return {"ok": sim["status"] == "COMPLETED", "status": sim["status"], "simulation_id": sim_id}
