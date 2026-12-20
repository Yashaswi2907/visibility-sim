"""Scenario and simulation-configuration schemas (shared contract with the frontend).

Conventions (used everywhere in the code base):
- Relative humidity: percent, 0-100.
- Temperature: degrees Celsius.
- Wind speed: m/s. Wind direction: meteorological degrees, the direction the wind
  blows FROM (270 = westerly wind, blowing towards the east).
- Fog concentration: dimensionless, 0-1.
- Distances: metres. Time: hours inside the solver, minutes in the configuration.
"""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class ScenarioParams(BaseModel):
    model_config = ConfigDict(extra="forbid")

    base_temp_c: float = Field(1.0, ge=-30, le=15, description="Baseline air temperature at 200 m")
    temp_diurnal_amp_c: float = Field(1.5, ge=0, le=10)
    temp_trend_c_per_h: float = Field(0.0, ge=-3, le=3)
    lapse_rate_c_per_km: float = Field(-6.5, ge=-12, le=0)
    base_rh_pct: float = Field(92.0, ge=20, le=100)
    rh_trend_pct_per_h: float = Field(0.0, ge=-10, le=10)
    wind_speed_ms: float = Field(2.0, ge=0, le=20)
    wind_dir_deg: float = Field(270.0, ge=0, lt=360)
    wind_variability: float = Field(0.3, ge=0, le=1)
    initial_fog: float = Field(0.2, ge=0, le=1, description="Peak initial fog concentration")
    initial_fog_center: tuple[float, float] = Field((0.5, 0.5), description="Fractional (x, y) in the network bounding box")
    initial_fog_radius: float = Field(0.35, gt=0, le=2, description="Fraction of the network extent")
    formation_strength: float = Field(0.6, ge=0, le=5, description="a, per hour")
    dissipation_rate: float = Field(0.15, ge=0, le=5, description="lambda, per hour")
    diffusion_coeff: float = Field(0.4, ge=0, le=5, description="D, per hour")
    advection_coupling: float = Field(0.25, ge=0, le=1)
    rh_threshold_pct: float = Field(85.0, ge=50, le=99, description="RH0")
    tau_c: float = Field(1.5, gt=0, le=10, description="Temperature-spread sensitivity")
    network_size: int = Field(16, ge=6, le=40, description="Target number of road segments")
    elevation_variation_m: float = Field(80.0, ge=0, le=1200)
    curvature_bias: float = Field(0.0, ge=0, le=0.6)
    road_wetness_base: float = Field(0.3, ge=0, le=1)

    @model_validator(mode="after")
    def _check_center(self) -> "ScenarioParams":
        cx, cy = self.initial_fog_center
        if not (0 <= cx <= 1 and 0 <= cy <= 1):
            raise ValueError("initial_fog_center must be within [0, 1] x [0, 1]")
        return self


OptimizerChoice = Literal["none", "greedy", "milp", "both"]


class SimulationConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scenario_id: str | None = None
    scenario_name: str = "Custom"
    params: ScenarioParams = Field(default_factory=ScenarioParams)
    duration_h: float = Field(8.0, ge=1, le=48)
    time_step_min: int = Field(10, ge=2, le=60)
    seed: int = Field(42, ge=0, le=2**31 - 1)
    resource_budget: float = Field(40.0, ge=0, le=10_000)
    optimizer: OptimizerChoice = "both"
    decision_period_min: int = Field(60, ge=10, le=240)

    @model_validator(mode="after")
    def _check_steps(self) -> "SimulationConfig":
        steps = self.duration_h * 60 / self.time_step_min
        if steps > 1000:
            raise ValueError("duration_h / time_step produces more than 1000 steps")
        if self.decision_period_min < self.time_step_min:
            raise ValueError("decision_period_min must be >= time_step_min")
        return self
