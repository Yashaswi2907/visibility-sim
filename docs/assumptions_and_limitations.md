# Assumptions and limitations

* **Synthetic data only.** Road networks and weather are procedurally generated from a seed. The
  core product needs no internet access and no API keys. No external data source is integrated yet.
* **Simplified fog physics.** The formation driver and graph transport are a reduced-order model
  chosen for transparency and speed, not a numerical weather prediction model.
* **Graph transport is first-order upwind**, which smears fog fronts (numerical diffusion) on coarse
  networks. `advection_coupling` is an effective fog-bank speed fraction, not a measured constant.
* **Visibility is modelled** (Koschmieder with a linear extinction mapping). It is not verified
  against observations.
* **Risk is a severity index** combining modelled visibility, road state and geometry with fixed
  weights (0.65/0.20/0.15). It is not an accident probability and has not been calibrated on crash
  data.
* **Interventions are recommendations.** Effectiveness values are illustrative modelling inputs.
* **Exposure** (km·risk·h) is a proxy used to compare strategies, not a measure of harm.
* **Scale.** Admin listings in DynamoDB use Scan with an entity filter and the audit log uses a
  single partition — fine for hackathon volumes, not for production scale.
* **Rate limiting** is in-memory per process; on Lambda each warm container keeps its own counters.
  API Gateway throttling (template) is the hard limit.
* **Sessions** are JWTs in HttpOnly cookies; logout, password change, deactivation and role change
  invalidate all of a user's tokens through a per-user token version.
