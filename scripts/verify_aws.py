#!/usr/bin/env python3
"""Verify a real AWS deployment end to end and print evidence for the demo.

Steps (each prints PASS/FAIL; nothing is assumed):
  1. Read the CloudFormation stack outputs.
  2. GET /api/health on API Gateway and check it reports AWS mode.
  3. Log in with the demo USER (VISIM_DEMO_USER_EMAIL / VISIM_DEMO_USER_PASSWORD).
  4. Submit a simulation and poll until COMPLETED/FAILED.
  5. Read the job record directly from DynamoDB.
  6. HEAD the result object in S3.
  7. Find the worker's CloudWatch log lines for this simulation id.

Usage:  python scripts/verify_aws.py --stack visibilitysim --region us-east-1
Requires AWS credentials in the environment (standard boto3 chain) and network access.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.request
from http.cookiejar import CookieJar


def step(name: str, ok: bool, detail: str = "") -> None:
    print(f"[{'PASS' if ok else 'FAIL'}] {name}" + (f" — {detail}" if detail else ""))
    if not ok:
        sys.exit(1)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--stack", default="visibilitysim")
    ap.add_argument("--region", default=os.getenv("AWS_REGION", "us-east-1"))
    ap.add_argument("--scenario", default="moving-fog-front")
    args = ap.parse_args()

    import boto3

    cf = boto3.client("cloudformation", region_name=args.region)
    outs = {o["OutputKey"]: o["OutputValue"] for o in cf.describe_stacks(StackName=args.stack)["Stacks"][0]["Outputs"]}
    step("stack outputs", {"ApiUrl", "TableName", "BucketName", "WorkerLogGroup"} <= set(outs), json.dumps(outs))
    api = outs["ApiUrl"].rstrip("/")

    jar = CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    csrf = {"v": ""}

    def call(method: str, path: str, body: dict | None = None) -> dict:
        req = urllib.request.Request(api + path, method=method, data=json.dumps(body).encode() if body else None,
                                     headers={"content-type": "application/json", "x-visim-csrf": csrf["v"]})
        with opener.open(req, timeout=30) as r:
            return json.loads(r.read() or b"{}")

    h = call("GET", "/api/health")
    step("API Gateway -> API Lambda", h.get("mode") == "AWS", json.dumps(h))

    email, pw = os.getenv("VISIM_DEMO_USER_EMAIL"), os.getenv("VISIM_DEMO_USER_PASSWORD")
    if not email or not pw:
        sys.exit("set VISIM_DEMO_USER_EMAIL and VISIM_DEMO_USER_PASSWORD (seed them with scripts/seed_demo.py in aws mode)")
    login = call("POST", "/api/auth/user/login", {"email": email, "password": pw})
    csrf["v"] = login["csrf_token"]
    step("user login", login["user"]["role"] == "USER")

    sim = call("POST", "/api/simulations", {"scenario_id": args.scenario, "resource_budget": 40, "optimizer": "both"})
    sid = sim["id"]
    step("simulation queued", sim["status"] == "QUEUED", sid)
    t0 = time.time()
    while time.time() - t0 < 300:
        sim = call("GET", f"/api/simulations/{sid}")
        if sim["status"] in {"COMPLETED", "FAILED"}:
            break
        time.sleep(2)
    step("worker Lambda completed the job", sim["status"] == "COMPLETED",
         f"status={sim['status']} env={sim.get('execution_env')} error={sim.get('error')}")
    step("job executed in AWS", sim.get("execution_env") == "aws")

    item = boto3.resource("dynamodb", region_name=args.region).Table(outs["TableName"]).get_item(
        Key={"pk": f"SIM#{sid}", "sk": "META"}).get("Item")
    step("DynamoDB job record", bool(item) and item["status"] == "COMPLETED",
         f"table={outs['TableName']} pk=SIM#{sid} result_key={item and item.get('result_key')}")

    head = boto3.client("s3", region_name=args.region).head_object(Bucket=outs["BucketName"], Key=item["result_key"])
    step("S3 result object", head["ContentLength"] > 0,
         f"s3://{outs['BucketName']}/{item['result_key']} ({head['ContentLength']} bytes)")

    logs = boto3.client("logs", region_name=args.region)
    events = []
    for _ in range(10):  # CloudWatch ingestion can lag a few seconds
        events = logs.filter_log_events(logGroupName=outs["WorkerLogGroup"], filterPattern=f'"{sid}"',
                                        startTime=int((t0 - 60) * 1000)).get("events", [])
        if events:
            break
        time.sleep(3)
    step("CloudWatch worker logs", bool(events), f"{len(events)} events in {outs['WorkerLogGroup']}")
    for e in events[:5]:
        print("    ", e["message"].strip()[:200])


if __name__ == "__main__":
    main()
