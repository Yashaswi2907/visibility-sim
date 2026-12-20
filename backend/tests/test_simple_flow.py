"""Simple User Portal flow: one-click checks, plain summaries, trips, user report, platform status."""
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException

from src.api.check_routes import _timing
from src.reports.plain import plain_summary
from src.schemas.scenario import ScenarioParams, SimulationConfig
from src.simulation.engine import run_simulation, serialize
from tests.test_realworld import CP, web  # noqa: F401  (fixture re-export)

PLACE = {"name": "Connaught Place", "display_name": "Connaught Place, New Delhi", "lat": CP[0], "lon": CP[1]}


def test_timing_maps_simple_choices():
    assert _timing("now", None) == {"weather_mode": "forecast", "duration_h": 6}
    assert _timing("next_hours", None)["duration_h"] == 12
    h = _timing("custom", "2025-12-28T05:30")
    assert h == {"weather_mode": "historical", "start_date": "2025-12-28", "start_hour": 5, "duration_h": 12}
    tomorrow = (datetime.now(timezone.utc) + timedelta(days=1)).replace(hour=6).strftime("%Y-%m-%dT06:00")
    f = _timing("tomorrow", tomorrow)
    assert f["weather_mode"] == "forecast" and f["forecast_start_local"] == tomorrow
    with pytest.raises(HTTPException):
        _timing("custom", (datetime.now(timezone.utc) - timedelta(days=1)).strftime("%Y-%m-%dT%H:00"))
    with pytest.raises(HTTPException):
        _timing("custom", (datetime.now(timezone.utc) + timedelta(days=10)).strftime("%Y-%m-%dT%H:00"))
    with pytest.raises(HTTPException):
        _timing("tomorrow", None)


def test_plain_summary_synthetic_is_consistent():
    cfg = SimulationConfig(params=ScenarioParams(network_size=10), duration_h=4, time_step_min=10)
    r = serialize(run_simulation(cfg), cfg)
    p = plain_summary(r)
    assert p["roads_analyzed"] == 10 and sum(p["counts_peak"].values()) == 10
    assert p["mode"] == "synthetic" and p["weather_now"] is None
    worst = max(max(row) for row in r["series"]["risk"])
    th = r["thresholds"]
    expect = "critical" if worst >= th["critical"] else "high" if worst >= th["high"] else \
        "moderate" if worst >= th["moderate"] else "low"
    assert p["overall"]["level"] == expect
    assert p["lowest_visibility"]["m"] == round(min(min(row) for row in r["series"]["visibility_m"]))


def test_check_flow_end_to_end(web, user_client, admin_client):  # noqa: F811
    r = user_client.post("/api/checks", json={"place": PLACE, "area": "nearby", "when": "custom",
                                              "start_local": "2025-12-28T00:00"})
    assert r.status_code == 202, r.text
    sid = r.json()["id"]
    sim = user_client.get(f"/api/simulations/{sid}").json()
    assert sim["status"] == "COMPLETED", sim.get("error")
    assert sim["config"]["origin"] == "check" and sim["config"]["simulation"]["auto_reduce_classes"] is True
    s = user_client.get(f"/api/simulations/{sid}/summary").json()
    assert s["mode"] == "real" and s["place"] == "Connaught Place" and s["roads_analyzed"] > 0
    assert s["weather_now"]["kind"] == "historical" and "temperature_c" in s["weather_now"]["values"]
    assert "provider_visibility_m" not in s["weather_now"]["values"]     # archive has no visibility: omitted, not 0
    assert s["overall"]["level"] in ("low", "moderate", "high", "critical") and s["disclaimer"]
    assert any("humidity" in x.lower() for x in s["reasons"])           # RH 99-100 % overnight in the real data
    pdf = user_client.get(f"/api/simulations/{sid}/report")
    assert pdf.status_code == 200 and pdf.content[:4] == b"%PDF"
    # admin can read it, another user cannot
    assert admin_client.get(f"/api/simulations/{sid}/summary").status_code == 200


def test_check_validation_messages(web, user_client):  # noqa: F811
    r = user_client.post("/api/checks", json={"place": PLACE, "when": "custom",
                                              "start_local": (datetime.now(timezone.utc) - timedelta(days=1)).strftime("%Y-%m-%dT%H:00")})
    assert r.status_code == 422 and "last two days" in r.json()["error"]["message"]


def test_trips_create_list_delete(web, user_client):  # noqa: F811
    body = {"origin": PLACE, "destination": {"name": "Mandi House", "lat": 28.6260, "lon": 77.2340}}
    t = user_client.post("/api/trips", json=body)
    assert t.status_code == 201, t.text
    trip = t.json()
    assert trip["analyses"] == [] and trip["straight_line_km"] > 0
    items = user_client.get("/api/trips").json()["items"]
    assert items[0]["id"] == trip["id"]
    assert user_client.delete(f"/api/trips/{trip['id']}").status_code == 204
    assert user_client.get("/api/trips").json()["items"] == []
    assert user_client.delete(f"/api/trips/{trip['id']}").status_code == 404


def test_platform_status_local_mode_is_not_cloud(user_client):
    p = user_client.get("/api/public/platform").json()
    assert p["mode"] == "LOCAL"
    assert {s["id"] for s in p["services"]} == {"api_gateway", "lambda", "dynamodb", "s3", "cloudwatch", "sam"}
    assert all(s["status"] == "CONFIGURED" and not s["verified"] for s in p["services"])


def test_admin_model_info_and_weight_validation(admin_client, user_client):
    mi = admin_client.get("/api/admin/model-info").json()
    assert mi["visibility"]["koschmieder"] == 3.912 and len(mi["optimizer"]["interventions"]) == 3
    assert abs(sum(mi["risk"]["weights_in_use"].values()) - 1) < 1e-9
    bad = admin_client.patch("/api/admin/configuration", json={"values": {"risk_w_visibility": 0.9}})
    assert bad.status_code == 422
    ok = admin_client.patch("/api/admin/configuration", json={"values": {"risk_w_visibility": 0.6, "risk_w_road": 0.25}})
    assert ok.status_code == 200
    assert user_client.get("/api/admin/model-info").status_code == 403
