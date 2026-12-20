# AWS deployment

Resources (`infrastructure/template.yaml`, AWS SAM):

| Resource | Purpose |
|---|---|
| HTTP API (API Gateway) | `/{proxy+}` → API Lambda, CORS for your frontend origin, 20 req/s throttle |
| `ApiFunction` (container image, `src.main.handler`) | FastAPI via Mangum |
| `WorkerFunction` (same image, `src.worker.handler`) | runs one simulation + optimisation; reserved concurrency 5 |
| DynamoDB single table (+ `gsi1` email lookup, `gsi2` per-user simulations) | users, jobs, scenarios, optimisation runs, config, audit |
| S3 bucket (private, SSE, 30-day expiry) | `simulations/<id>/result.json`, `optimization.json`, `report.pdf` |
| CloudWatch log groups (14-day retention) | structured JSON job logs |
| IAM | SAM policy templates scoped to the table, bucket and worker function |

The image is a container because NumPy + SciPy exceed the zip limit; the Docker build runs a tiny
`scipy.optimize.milp` problem and fails if the solver does not work in the Lambda runtime.

## Steps

```bash
# 1. secret (once)
aws ssm put-parameter --name /visibilitysim/jwt-secret --type String \
  --value "$(python -c 'import secrets;print(secrets.token_urlsafe(48))')"

# 2. build + deploy (Docker and the SAM CLI required)
cd infrastructure
sam build
sam deploy --guided --parameter-overrides AllowedOrigin=http://localhost:5173

# 3. demo accounts in DynamoDB (values from the stack outputs)
cd ..
VISIM_MODE=aws AWS_REGION=us-east-1 VISIM_DYNAMODB_TABLE=<TableName> VISIM_S3_BUCKET=<BucketName> \
VISIM_WORKER_FUNCTION=<WorkerFunctionName> VISIM_JWT_SECRET=<same secret> VISIM_COOKIE_SECURE=true \
VISIM_DEMO_USER_EMAIL=... VISIM_DEMO_USER_PASSWORD=... VISIM_DEMO_ADMIN_EMAIL=... VISIM_DEMO_ADMIN_PASSWORD=... \
python scripts/seed_demo.py

# 4. frontend against the deployed API
cd frontend && VITE_API_BASE=<ApiUrl> npm run dev          # http://localhost:5173

# 5. evidence for the demo: Lambda run, DynamoDB record, S3 object, CloudWatch logs
VISIM_DEMO_USER_EMAIL=... VISIM_DEMO_USER_PASSWORD=... python scripts/verify_aws.py --stack visibilitysim
```

The UI badge switches to **AWS MODE**, simulation records show `execution_env = aws`, and Admin →
AWS / Service Health runs live checks against DynamoDB, S3, the worker Lambda and CloudWatch. Any
failing check is shown as `error`, never as connected.

## Cost control

AWS is not automatically free. On-demand DynamoDB, a 30-day S3 lifecycle rule, 14-day log retention,
worker concurrency 5 and API throttling keep a hackathon demo to cents, but:

* create an AWS Budget with an email alert (e.g. USD 5) before deploying;
* watch *Billing → Cost Explorer* filtered by the stack's tags/resources;
* run `sam delete --stack-name visibilitysim` (and empty the bucket) when finished.

## What was verified without an AWS account

The AWS storage code runs against **moto** in `tests/test_aws_storage.py`, including the full API in
aws mode; the template passes `cfn-lint`; every pinned dependency has a Python 3.12 manylinux wheel;
the suite passes on Python 3.12. A real deployment and `verify_aws.py` run still has to be done with
your AWS account.
