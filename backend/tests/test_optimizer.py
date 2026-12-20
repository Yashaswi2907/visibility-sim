import numpy as np
import pytest

from src.optimizer.model import (Intervention, build_problem, check_feasibility, evaluate,
                                 solve_baseline, solve_greedy, solve_milp)


def make_problem(budget=20.0, seed=0, **kw):
    rng = np.random.default_rng(seed)
    risk = np.clip(rng.normal(55, 20, size=(24, 8)), 0, 100)
    speeds = ["high", "medium", "low", "high", "low", "medium", "high", "low"]
    return build_problem(risk, rng.uniform(500, 1500, 8), speeds, [f"S{i:02d}" for i in range(8)],
                         dt_h=1 / 6, period_steps=6, budget=budget, **kw)


def test_zero_budget_selects_nothing():
    p = make_problem(0.0)
    for solver in (solve_greedy, solve_milp):
        x, r = solver(p)
        assert x.sum() == 0 and r["assignments"] == []


@pytest.mark.parametrize("budget", [3, 10, 25, 60])
def test_budget_respected_and_feasible(budget):
    p = make_problem(budget)
    for solver in (solve_greedy, solve_milp):
        x, r = solver(p)
        assert r["resource_cost"] <= budget + 1e-9
        assert check_feasibility(p, x) == []


def test_milp_binary_and_not_worse_than_greedy():
    p = make_problem(25)
    xg, g = solve_greedy(p)
    xm, m = solve_milp(p)
    assert m["status"] == "optimal"
    assert set(np.unique(xm)) <= {0.0, 1.0}
    assert m["objective"] <= g["objective"] + 1e-6


def test_greedy_reproducible():
    p = make_problem(25)
    assert solve_greedy(p)[1]["assignments"] == solve_greedy(p)[1]["assignments"]


def test_baseline_exposure_correct():
    p = make_problem(10)
    _, b = solve_baseline(p)
    assert b["exposure"] == pytest.approx(float((p.lengths_km[:, None] * p.exposure).sum()), rel=1e-6)
    assert b["improvement_pct"] == 0.0


def test_utilization_correct():
    p = make_problem(10)
    x, r = solve_milp(p)
    assert r["utilization_pct"] == pytest.approx(100 * float((x * p.cost).sum()) / 10, abs=0.01)


def test_invalid_assignments_detected():
    p = make_problem(100)
    x = np.zeros(p.shape)
    low = p.speed_category.index("low")
    x[low, 0, 1] = 1  # speed reduction on a low-speed road is incompatible
    assert any("incompatible" in e for e in check_feasibility(p, x))
    x = np.zeros(p.shape)
    x[0, 0, 1] = x[0, 0, 2] = 1  # speed + patrol exceeds effectiveness cap
    assert any("effectiveness" in e for e in check_feasibility(p, x))
    x = np.zeros(p.shape)
    x[0, 1, 0] = 1  # signage for one period mid-horizon violates min duration 2
    assert any("minimum duration" in e for e in check_feasibility(p, x))


def test_invalid_problem_rejected():
    with pytest.raises(ValueError):
        make_problem(-1)
    with pytest.raises(ValueError):
        make_problem(5, interventions=(Intervention("bad", "Bad", cost=0, effectiveness=0.5, capacity=1),))


def test_unavailable_intervention_unused():
    ivs = (Intervention("patrol", "Patrol", 1.0, 0.5, 3, available_periods=(0,)),)
    p = make_problem(50, interventions=ivs)
    for solver in (solve_greedy, solve_milp):
        x, _ = solver(p)
        assert x[:, 1:, 0].sum() == 0


def test_evaluate_matches_report():
    p = make_problem(30)
    x, r = solve_milp(p)
    ev = evaluate(p, x)
    assert r["exposure"] == pytest.approx(ev["exposure"], abs=1e-2)
