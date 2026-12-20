import json
from pathlib import Path

import networkx as nx
import numpy as np
import pytest

from src.environment.weather import dew_point_magnus
from src.risk.hazard import analyze_future
from src.risk.scoring import (RiskWeights, categorize, risk_score, visibility_hazard)
from src.risk.visibility import V_CLEAR_M, extinction, visibility_from_extinction, visibility_m
from src.schemas.scenario import ScenarioParams, SimulationConfig
from src.simulation.engine import run_simulation, serialize
from src.simulation.fog import build_operator, formation_signal, step_fog
from src.simulation.road_graph import generate_road_network

SCEN_DIR = Path(__file__).resolve().parents[2] / "data" / "scenarios"


def cfg_for(name: str, seed: int = 42) -> SimulationConfig:
    s = json.loads((SCEN_DIR / f"{name}.json").read_text())
    return SimulationConfig(params=ScenarioParams(**s["params"]), seed=seed)


def line_operator(n=3, spacing=1000.0):
    mids = np.array([[k * spacing, 0.0] for k in range(n)])
    nbrs = [[j for j in (k - 1, k + 1) if 0 <= j < n] for k in range(n)]
    return build_operator(mids, nbrs, np.full(n, spacing))


# --- road graph ---------------------------------------------------------------------------

def test_graph_connected_default_size_and_fields():
    net = generate_road_network(16, seed=1)
    assert 12 <= net.n <= 20
    assert nx.is_connected(net.graph)
    d = net.to_dict()
    for seg in d["segments"]:
        for key in ("segment_id", "length_m", "elevation_m", "curvature", "road_type", "speed_category",
                    "wetness", "polyline", "adjacent_segments"):
            assert key in seg
        assert seg["length_m"] > 0


def test_graph_reproducible_by_seed():
    a, b, c = (generate_road_network(16, s).to_dict() for s in (7, 7, 8))
    assert a == b
    assert a != c


# --- environment ----------------------------------------------------------------------------

def test_magnus_dew_point_known_values():
    assert dew_point_magnus(20.0, 100.0) == pytest.approx(20.0, abs=1e-9)
    assert dew_point_magnus(20.0, 50.0) == pytest.approx(9.26, abs=0.05)
    assert dew_point_magnus(0.0, 80.0) < 0.0
    with pytest.raises(ValueError):
        dew_point_magnus(10.0, 0.0)


# --- fog --------------------------------------------------------------------------------------

def test_formation_increases_near_saturation():
    lo = formation_signal(np.array([80.0]), np.array([5.0]), dew_point_magnus(5.0, 80.0), 85.0, 1.5)
    hi = formation_signal(np.array([99.0]), np.array([5.0]), dew_point_magnus(5.0, 99.0), 85.0, 1.5)
    assert lo[0] == 0.0
    assert hi[0] > 0.5


def test_diffusion_exchanges_and_conserves():
    op = line_operator()
    F0 = np.array([1.0, 0.0, 0.0])
    F1 = step_fog(F0, op, 1.0, np.zeros(3), np.zeros(3), 0.0, D=0.5, a_form=0.0, lam=0.0, coupling=0.0)
    assert F1[1] > 0 and F1[0] < 1
    assert F1.sum() == pytest.approx(1.0, abs=1e-9)


def test_fog_decays_without_source():
    op = line_operator()
    F = np.full(3, 0.8)
    for _ in range(10):
        F = step_fog(F, op, 1.0, np.zeros(3), np.zeros(3), 0.0, D=0.3, a_form=0.5, lam=0.4, coupling=0.0)
    assert F.max() < 0.8 * np.exp(-0.4 * 10) * 1.05


def test_wind_transports_downwind():
    op = line_operator()
    F0 = np.array([0.0, 1.0, 0.0])
    kw = dict(S=np.zeros(3), wind_ms=np.full(3, 5.0), D=0.0, a_form=0.0, lam=0.0, coupling=0.2)
    east = step_fog(F0, op, 0.5, wind_dir_deg=270.0, **kw)   # westerly wind blows towards +x
    west = step_fog(F0, op, 0.5, wind_dir_deg=90.0, **kw)
    assert east[2] > 0 and east[0] == 0
    assert west[0] > 0 and west[2] == 0


def test_fog_bounded_for_all_scenarios():
    for f in SCEN_DIR.glob("*.json"):
        out = run_simulation(cfg_for(f.stem))
        assert out.fog.min() >= 0 and out.fog.max() <= 1


def test_seed_reproducibility():
    a = run_simulation(cfg_for("moving-fog-front", 3))
    b = run_simulation(cfg_for("moving-fog-front", 3))
    c = run_simulation(cfg_for("moving-fog-front", 4))
    assert np.array_equal(a.fog, b.fog) and np.array_equal(a.risk, b.risk)
    assert not np.array_equal(a.risk, c.risk)


def test_clear_conditions_give_high_visibility():
    p = ScenarioParams(base_rh_pct=55, rh_trend_pct_per_h=0, initial_fog=0.0, temp_diurnal_amp_c=0)
    out = run_simulation(SimulationConfig(params=p, duration_h=4))
    assert out.visibility.min() > 10_000


def test_serialized_output_fields():
    cfg = cfg_for("clear-to-fog")
    d = serialize(run_simulation(cfg), cfg)
    for k in ("network", "times_h", "series", "hazard", "summary"):
        assert k in d
    for k in ("fog", "visibility_m", "risk", "temperature_c", "relative_humidity_pct", "dew_point_c"):
        assert np.array(d["series"][k]).shape == (len(d["times_h"]), d["summary"]["segments"])
    json.dumps(d)


def test_moving_front_produces_later_hazards():
    out = run_simulation(cfg_for("moving-fog-front"))
    assert any(h["becomes_hazardous_later"] for h in out.hazard)


# --- visibility -----------------------------------------------------------------------------

def test_visibility_monotone_and_bounded():
    F = np.linspace(0, 1, 11)
    V = visibility_m(F)
    assert np.all(np.diff(V) < 0)
    assert np.all(np.isfinite(V)) and V.max() <= V_CLEAR_M and V.min() >= 10
    assert np.all(np.diff(extinction(F)) > 0)


def test_invalid_extinction_rejected():
    with pytest.raises(ValueError):
        visibility_from_extinction(np.array([0.0]))
    with pytest.raises(ValueError):
        visibility_from_extinction(np.array([-1.0]))
    with pytest.raises(ValueError):
        extinction(np.array([1.5]))


# --- risk -----------------------------------------------------------------------------------

def test_visibility_hazard_decreases_with_visibility():
    h = visibility_hazard(np.array([20, 100, 500, 1000, 5000]))
    assert np.all(np.diff(h) <= 0) and h[0] == 1.0 and h[-1] == 0.0


def test_weights_and_risk_range():
    w = RiskWeights()
    assert w.visibility + w.road + w.geometry == pytest.approx(1.0)
    with pytest.raises(ValueError):
        RiskWeights(0.5, 0.5, 0.5).validate()
    rng = np.random.default_rng(0)
    r = risk_score(rng.random(100), rng.random(100), rng.random(100))
    assert r.min() >= 0 and r.max() <= 100


def test_categories_match_thresholds():
    cats = categorize(np.array([0, 24.9, 25, 49.9, 50, 74.9, 75, 100]))
    assert list(cats) == ["Low", "Low", "Moderate", "Moderate", "High", "High", "Critical", "Critical"]


def test_future_hazard_analysis():
    risk = np.array([[10.0], [30.0], [60.0], [80.0], [40.0]])
    vis = np.array([[5000.0], [2000.0], [400.0], [100.0], [800.0]])
    h = analyze_future(risk, vis, np.arange(5) * 0.5, ["S01"])[0]
    assert h["time_to_high_risk_h"] == 1.0
    assert h["time_to_peak_h"] == 1.5
    assert h["duration_above_high_h"] == 1.0
    assert h["becomes_hazardous_later"] is True
    assert h["max_rate_of_increase_per_h"] == 60.0
