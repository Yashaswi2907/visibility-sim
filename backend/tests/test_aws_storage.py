"""AWS storage layer against moto's in-process DynamoDB/S3 emulation.

These tests verify our code paths for DynamoDB and S3. They are NOT a test of a
real AWS deployment; see scripts/verify_aws.py for that.
"""
import json

import boto3
import pytest
from moto import mock_aws

from src.schemas.scenario import ScenarioParams, SimulationConfig
from src.services.jobs import execute_job, load_optimization, load_result
from src.storage.base import NotFound
from src.storage.blobs import S3BlobStore
from src.storage.dynamo_repo import DynamoRepository

TABLE, BUCKET, REGION = "visim-test", "visim-test-bucket", "us-east-1"


def create_table(name: str = TABLE) -> None:
    """Mirror of the table defined in infrastructure/template.yaml."""
    boto3.client("dynamodb", region_name=REGION).create_table(
        TableName=name, BillingMode="PAY_PER_REQUEST",
        AttributeDefinitions=[{"AttributeName": a, "AttributeType": "S"} for a in
                              ("pk", "sk", "gsi1pk", "gsi1sk", "gsi2pk", "gsi2sk")],
        KeySchema=[{"AttributeName": "pk", "KeyType": "HASH"}, {"AttributeName": "sk", "KeyType": "RANGE"}],
        GlobalSecondaryIndexes=[
            {"IndexName": "gsi1", "KeySchema": [{"AttributeName": "gsi1pk", "KeyType": "HASH"},
                                                {"AttributeName": "gsi1sk", "KeyType": "RANGE"}],
             "Projection": {"ProjectionType": "ALL"}},
            {"IndexName": "gsi2", "KeySchema": [{"AttributeName": "gsi2pk", "KeyType": "HASH"},
                                                {"AttributeName": "gsi2sk", "KeyType": "RANGE"}],
             "Projection": {"ProjectionType": "ALL"}}])


@pytest.fixture()
def aws(monkeypatch):
    for k, v in {"AWS_ACCESS_KEY_ID": "testing", "AWS_SECRET_ACCESS_KEY": "testing", "AWS_DEFAULT_REGION": REGION}.items():
        monkeypatch.setenv(k, v)
    with mock_aws():
        create_table()
        boto3.client("s3", region_name=REGION).create_bucket(Bucket=BUCKET)
        yield DynamoRepository(TABLE, REGION), S3BlobStore(BUCKET, REGION)


def test_dynamo_users(aws):
    repo, _ = aws
    u = repo.create_user("A@Example.org", "A", "hash", "ADMIN")
    assert repo.get_user_by_email("a@example.org")["id"] == u["id"]
    with pytest.raises(ValueError):
        repo.create_user("a@example.org", "dup", "h", "USER")
    repo.create_user("b@example.org", "B", "h", "USER")
    assert repo.count_users() == {"total": 2, "active": 2, "active_admins": 1}
    assert repo.update_user(u["id"], is_active=False, token_version=3)["token_version"] == 3
    assert repo.list_users("b@", None, 1, 10)["total"] == 1
    assert repo.ping()


def test_dynamo_and_s3_job_roundtrip(aws):
    repo, blobs = aws
    u = repo.create_user("u@example.org", "U", "h", "USER")
    cfg = SimulationConfig(params=ScenarioParams(network_size=10), duration_h=3, optimizer="both", resource_budget=15)
    repo.create_simulation({"id": "sim_1", "user_id": u["id"], "scenario_id": None, "scenario_name": "Custom",
                            "status": "QUEUED", "created_at": "2026-12-18T00:00:00+00:00", "duration_h": 3,
                            "resource_budget": 15.0, "optimization_method": None, "execution_env": "aws",
                            "config": {"simulation": cfg.model_dump(mode="json"),
                                       "system": {"risk_moderate": 25, "risk_high": 50, "risk_critical": 75,
                                                  "v_safe_m": 1000, "v_min_m": 50}}})
    sim = execute_job(repo, blobs, "sim_1", "aws")
    assert sim["status"] == "COMPLETED", sim.get("error")
    assert sim["execution_env"] == "aws" and isinstance(sim["summary"]["max_risk"], float)
    assert blobs.exists("simulations/sim_1/result.json")
    assert load_result(blobs, sim)["summary"]["segments"] > 0
    assert load_optimization(blobs, "sim_1")["runs"]["milp"]["status"] == "optimal"
    assert len(repo.list_optimization_runs("sim_1")) == 3
    assert repo.list_simulations(user_id=u["id"])["total"] == 1
    assert repo.list_simulations(status="COMPLETED")["total"] == 1
    repo.delete_simulation("sim_1")
    assert blobs.delete_prefix("simulations/sim_1/") >= 2
    with pytest.raises(NotFound):
        blobs.get_bytes("simulations/sim_1/result.json")


def test_dynamo_scenarios_config_audit(aws):
    repo, _ = aws
    repo.create_scenario({"id": "s1", "name": "S", "params": {"base_rh_pct": 95}, "duration_h": 8, "time_step_min": 10,
                          "is_builtin": True, "published": True})
    assert repo.get_scenario("s1")["owner_id"] is None
    assert repo.update_scenario("s1", published=False)["published"] is False
    repo.set_config({"a": 1.5})
    assert repo.get_config() == {"a": 1.5}
    repo.add_audit("x@example.org", "admin.config_change", "system", "success", {"k": 1})
    assert repo.list_audit("admin.config_change", None, 1, 10)["items"][0]["details"] == {"k": 1}
    json.dumps(repo.list_scenarios())


def test_full_api_in_aws_mode(monkeypatch):
    """The whole API running on DynamoDB + S3 (moto). Health must NOT claim Lambda is up when it is not."""
    from fastapi.testclient import TestClient

    from src.config import load_settings
    from src.main import create_app
    from src.services.context import build_context

    from .conftest import InlineDispatcher

    env = {"AWS_ACCESS_KEY_ID": "testing", "AWS_SECRET_ACCESS_KEY": "testing", "AWS_DEFAULT_REGION": REGION,
           "AWS_REGION": REGION, "VISIM_MODE": "aws", "VISIM_DYNAMODB_TABLE": TABLE, "VISIM_S3_BUCKET": BUCKET,
           "VISIM_WORKER_FUNCTION": "visim-worker-missing", "VISIM_JWT_SECRET": "z" * 48, "VISIM_COOKIE_SECURE": "false"}
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    with mock_aws():
        create_table()
        boto3.client("s3", region_name=REGION).create_bucket(Bucket=BUCKET)
        disp = InlineDispatcher()
        ctx = build_context(load_settings(), dispatcher_override=disp)
        disp.ctx = ctx
        c = TestClient(create_app(ctx=ctx))
        r = c.post("/api/auth/register", json={"email": "a@example.org", "name": "A", "password": "AwsMode12345"})
        c.headers["x-visim-csrf"] = r.json()["csrf_token"]
        assert {s["id"] for s in c.get("/api/scenarios").json()["items"]} >= {"moving-fog-front"}
        sid = c.post("/api/simulations", json={"scenario_id": "clear-to-fog", "duration_h": 3}).json()["id"]
        assert c.get(f"/api/simulations/{sid}").json()["status"] == "COMPLETED"
        assert c.get(f"/api/simulations/{sid}/results").json()["optimization"]["runs"]["milp"]["status"] == "optimal"
        assert c.get("/api/simulations/history").json()["total"] == 1
        # admin view + truthful health
        from src.auth.security import hash_password
        ctx.repo.create_user("root@example.org", "Root", hash_password("RootPass1234"), "ADMIN")
        a = TestClient(create_app(ctx=ctx))
        a.post("/api/auth/admin/login", json={"email": "root@example.org", "password": "RootPass1234"})
        h = {x["service"]: x["status"] for x in a.get("/api/admin/system-health").json()["checks"]}
        assert h["database"] == "ok" and h["object_storage"] == "ok"
        assert h["aws_lambda_worker"] == "error"   # function does not exist -> reported as error, never "ok"


def test_dynamo_data_request_log(aws):
    repo, blobs = aws
    repo.add_data_request({"source": "overpass", "kind": "roads", "ok": False, "cached": False, "status_code": 504,
                           "duration_ms": 1200.5, "error": "provider timed out", "detail": {"region_id": "reg_x"}})
    repo.add_data_request({"source": "open-meteo-forecast", "kind": "weather_forecast", "ok": True, "cached": True})
    rows = repo.list_data_requests()
    assert len(rows) == 2 and {r["source"] for r in rows} == {"overpass", "open-meteo-forecast"}
    fail = next(r for r in rows if r["source"] == "overpass")
    assert fail["ok"] is False and fail["detail"] == {"region_id": "reg_x"} and fail["status_code"] == 504
    blobs.put_bytes("cache/roads/a.json", b"{}")
    assert blobs.list_keys("cache/roads/") == ["cache/roads/a.json"]
