"""Request/response schemas for the REST API."""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, model_validator

from .scenario import OptimizerChoice, ScenarioParams

Role = Literal["USER", "ADMIN"]


class RegisterIn(BaseModel):
    model_config = ConfigDict(extra="forbid")  # any "role" field is rejected outright
    email: EmailStr
    name: str = Field(min_length=1, max_length=80)
    password: str = Field(min_length=10, max_length=256)
    accepted_terms: bool = False   # recorded with a timestamp when true (the UI requires it)


class ForgotPasswordIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: EmailStr


class PlaceIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    label: str = Field(min_length=1, max_length=40)            # e.g. Home, Work, Grandma's
    name: str = Field(min_length=1, max_length=200)            # the place as geocoded
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)


class PlacePatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    label: str | None = Field(default=None, min_length=1, max_length=40)
    name: str | None = Field(default=None, min_length=1, max_length=200)
    lat: float | None = Field(default=None, ge=-90, le=90)
    lon: float | None = Field(default=None, ge=-180, le=180)


class LoginIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: EmailStr
    password: str = Field(min_length=1, max_length=256)


class ChangePasswordIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=10, max_length=256)


class ProfilePatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=80)


class UserOut(BaseModel):
    id: str
    email: str
    name: str
    role: Role
    is_active: bool
    created_at: str
    last_login_at: str | None = None
    auth_methods: list[str] = []
    google_email: str | None = None


class GoogleAuthIn(BaseModel):
    model_config = ConfigDict(extra="forbid")   # role / email / user id from the browser are rejected outright
    credential: str = Field(min_length=20, max_length=8192)
    portal: Literal["user", "admin"] = "user"


class GoogleLinkIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    link_token: str = Field(min_length=20, max_length=4096)
    password: str = Field(min_length=1, max_length=256)


class GoogleConnectIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    credential: str = Field(min_length=20, max_length=8192)


class ScenarioIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=80)
    description: str = Field("", max_length=500)
    params: ScenarioParams
    duration_h: float = Field(8.0, ge=1, le=48)
    time_step_min: int = Field(10, ge=2, le=60)


class ScenarioPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str | None = Field(None, min_length=1, max_length=80)
    description: str | None = Field(None, max_length=500)
    params: ScenarioParams | None = None
    duration_h: float | None = Field(None, ge=1, le=48)
    time_step_min: int | None = Field(None, ge=2, le=60)


class AdminScenarioIn(ScenarioIn):
    published: bool = False


class AdminScenarioPatch(ScenarioPatch):
    published: bool | None = None


class SimulationRequest(BaseModel):
    """Either a scenario_id (built-in / published / own) or explicit params."""
    model_config = ConfigDict(extra="forbid")
    scenario_id: str | None = None
    params: ScenarioParams | None = None
    duration_h: float | None = Field(None, ge=1, le=48)
    time_step_min: int | None = Field(None, ge=2, le=60)
    seed: int = Field(42, ge=0, le=2**31 - 1)
    resource_budget: float | None = Field(None, ge=0, le=10_000)
    optimizer: OptimizerChoice = "both"

    @model_validator(mode="after")
    def _one_source(self) -> "SimulationRequest":
        if self.scenario_id is None and self.params is None:
            raise ValueError("provide scenario_id or params")
        return self


class OptimizeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    method: Literal["none", "greedy", "milp"]
    resource_budget: float = Field(ge=0, le=10_000)
    greedy_fallback: bool = False


class StatusPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    is_active: bool


class RolePatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: Role


class SystemConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    default_duration_h: float = Field(8.0, ge=1, le=48)
    default_time_step_min: int = Field(10, ge=2, le=60)
    default_resource_budget: float = Field(40.0, ge=0, le=10_000)
    default_scenario_id: str = "moving-fog-front"
    risk_moderate: float = Field(25.0, gt=0, lt=100)
    risk_high: float = Field(50.0, gt=0, lt=100)
    risk_critical: float = Field(75.0, gt=0, le=100)
    v_safe_m: float = Field(1000.0, gt=0, le=20_000)
    v_min_m: float = Field(50.0, gt=0, le=5_000)
    max_network_size: int = Field(30, ge=6, le=40)
    max_duration_h: float = Field(24.0, ge=1, le=48)
    max_concurrent_jobs_per_user: int = Field(3, ge=1, le=20)
    supported_optimizers: list[Literal["none", "greedy", "milp", "both"]] = ["none", "greedy", "milp", "both"]
    # risk model weights (visibility, road class/speed, geometry); must sum to 1
    risk_w_visibility: float = Field(0.65, ge=0, le=1)
    risk_w_road: float = Field(0.20, ge=0, le=1)
    risk_w_geometry: float = Field(0.15, ge=0, le=1)
    # real-world fog model defaults used by the simple "Check road conditions" flow
    fog_rh_threshold_pct: float = Field(85.0, ge=50, le=99)
    fog_tau_c: float = Field(1.5, gt=0, le=10)
    fog_formation_strength: float = Field(0.6, ge=0, le=5)
    fog_dissipation_rate: float = Field(0.15, ge=0, le=5)
    fog_diffusion_coeff: float = Field(0.3, ge=0, le=5)
    fog_advection_coupling: float = Field(0.1, ge=0, le=1)
    fog_washout_per_mm: float = Field(0.5, ge=0, le=5)
    fog_elevation_adjustment: bool = True
    # defaults the simple user flow applies (users do not choose these)
    check_road_classes: list[str] = ["motorway", "trunk", "primary", "secondary", "tertiary",
                                     "motorway_link", "trunk_link", "primary_link"]
    check_time_step_min: int = Field(10, ge=5, le=60)
    check_resource_budget: float = Field(40.0, ge=0, le=10_000)
    check_optimizer: Literal["none", "greedy", "milp", "both"] = "both"
    check_radius_nearby_m: float = Field(1500, ge=300, le=10_000)
    check_radius_small_m: float = Field(3000, ge=300, le=10_000)
    check_radius_large_m: float = Field(6000, ge=300, le=10_000)
    # route finder: aggregation and sampling (see docs/route_analysis.md)
    route_w_high_pct: float = Field(0.5, ge=0, le=5)
    route_w_critical_pct: float = Field(1.0, ge=0, le=5)
    route_w_peak: float = Field(0.25, ge=0, le=5)
    route_tie_margin: float = Field(3.0, ge=0, le=50)
    route_segment_target_km: float = Field(5.0, ge=0.5, le=25)
    route_weather_spacing_km: float = Field(15.0, ge=3, le=100)
    route_spinup_h: float = Field(3.0, ge=0, le=12)

    @model_validator(mode="after")
    def _order(self) -> "SystemConfig":
        if abs(self.risk_w_visibility + self.risk_w_road + self.risk_w_geometry - 1.0) > 1e-6:
            raise ValueError("risk weights must sum to 1")
        from ..geo.regions import ROAD_CLASSES
        bad = [c for c in self.check_road_classes if c not in ROAD_CLASSES]
        if bad or not self.check_road_classes:
            raise ValueError(f"unknown or empty road classes: {bad}")
        if not (self.check_radius_nearby_m <= self.check_radius_small_m <= self.check_radius_large_m):
            raise ValueError("area presets must satisfy nearby <= small <= large")
        if not (self.risk_moderate < self.risk_high < self.risk_critical):
            raise ValueError("risk thresholds must satisfy moderate < high < critical")
        if not self.v_safe_m > self.v_min_m:
            raise ValueError("v_safe_m must exceed v_min_m")
        if not self.supported_optimizers:
            raise ValueError("at least one optimizer must be supported")
        return self


class ConfigPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    values: dict
