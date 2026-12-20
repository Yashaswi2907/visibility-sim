#!/usr/bin/env python3
"""Run the engine directly (no API) and write the full result JSON.

python scripts/generate_scenario.py moving-fog-front --seed 7 --out /tmp/run.json
"""
import argparse
import json
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "backend"))
from src.schemas.scenario import ScenarioParams, SimulationConfig  # noqa: E402
from src.simulation.engine import run_simulation, serialize  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("scenario")
ap.add_argument("--seed", type=int, default=42)
ap.add_argument("--duration", type=float)
ap.add_argument("--out", default="-")
a = ap.parse_args()
s = json.loads((root / "data" / "scenarios" / f"{a.scenario}.json").read_text())
cfg = SimulationConfig(scenario_id=s["id"], scenario_name=s["name"], params=ScenarioParams(**s["params"]),
                       duration_h=a.duration or s["duration_h"], time_step_min=s["time_step_min"], seed=a.seed)
res = serialize(run_simulation(cfg), cfg)
text = json.dumps(res)
if a.out == "-":
    print(json.dumps(res["summary"], indent=2))
else:
    Path(a.out).write_text(text)
    print(f"wrote {a.out} ({len(text)} bytes); summary: {json.dumps(res['summary'])}")
