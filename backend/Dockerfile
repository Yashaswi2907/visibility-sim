# Lambda container image (used for both the API and the worker function).
# A container image avoids the 250 MB zip limit with NumPy + SciPy (HiGHS MILP solver).
# Build context: repository root (see infrastructure/template.yaml DockerContext).
FROM public.ecr.aws/lambda/python:3.12

COPY backend/requirements.txt ${LAMBDA_TASK_ROOT}/requirements.txt
RUN pip install --no-cache-dir -r ${LAMBDA_TASK_ROOT}/requirements.txt

COPY backend/src ${LAMBDA_TASK_ROOT}/src
COPY data/scenarios ${LAMBDA_TASK_ROOT}/data/scenarios

# Built React app (run "npm run build" in frontend/ first). The API serves it from the same
# origin, so the session cookie is first-party and no CORS is needed.
COPY frontend/dist ${LAMBDA_TASK_ROOT}/frontend_dist
ENV VISIM_FRONTEND_DIST=${LAMBDA_TASK_ROOT}/frontend_dist

# Fail the image build if the MILP solver does not work in this runtime.
RUN python -c "import numpy as np; from scipy.optimize import milp, LinearConstraint; \
r = milp(c=-np.ones(2), constraints=LinearConstraint(np.ones((1,2)), 0, 1), integrality=np.ones(2), bounds=(0,1)); \
assert r.status == 0, r.message; print('scipy.optimize.milp OK in Lambda runtime')"

CMD ["src.main.handler"]