# Coordinator Quickstart

Within `datacore-platform/`, the supported staging-shell operator path
is the root compose/bootstrap/proof flow. This quickstart remains the
Coordinator-local topology guide inside the imported service tree.

This is the operator path for the supported **Runtime + Coordinator**
topology from the imported Coordinator service tree in
`datacore-platform/services/coordinator/`.

It uses:

- one bundled Postgres container
- one released Datacore Runtime image
- one locally built Coordinator image from this repo

Runtime remains the center of the topology. Coordinator discovers it by
explicit URL plus bearer token, per Runtime ADR 0010.

## Requirements

- Docker Engine 24+
- `docker compose` or `docker-compose`
- `python3`
- access to the Runtime image configured in
  [deploy/compose/.env.example](../../deploy/compose/.env.example)

## Files

- Compose stack:
  [deploy/compose/docker-compose.coordinator.yml](../../deploy/compose/docker-compose.coordinator.yml)
- Runtime env template:
  [deploy/compose/.env.example](../../deploy/compose/.env.example)
- Coordinator env template:
  [deploy/compose/coordinator.env.example](../../deploy/compose/coordinator.env.example)
- Bootstrap helper:
  [deploy/compose/bootstrap-coordinator.sh](../../deploy/compose/bootstrap-coordinator.sh)
- Quickstart executor profile:
  [deploy/compose/executors.quickstart.json](../../deploy/compose/executors.quickstart.json)

## Boot the stack

From the repo root:

```bash
cp deploy/compose/.env.example deploy/compose/.env
printf '\nDATACORE_COORDINATOR_PROJECT_SCOPE=%s\n' "operator-selected-project" >> deploy/compose/.env
bash deploy/compose/bootstrap-coordinator.sh
```

The bootstrap helper:

- generates Runtime secrets in `deploy/compose/.env` if the template
  still contains placeholders
- keeps `POSTGRES_PASSWORD` and `DATACORE_DATABASE_URL` aligned
- starts Postgres and Runtime
- creates a real Coordinator agent token in Runtime
- creates a real worker token for the quickstart worker
- writes `deploy/compose/coordinator.env`
- starts Coordinator with the `coordinator` compose profile

## First-task green path

Create one task that the quickstart worker can complete:

```bash
source deploy/compose/.env
WORK_PROJECT="operator-selected-project"
TASK_ID="quickstart-$(date +%s)"

curl -fsS -X POST "http://127.0.0.1:${DATACORE_HTTP_PORT}/api/v1/tasks" \
  -H "Authorization: Bearer ${DATACORE_HTTP_API_KEY}" \
  -H "Content-Type: application/json" \
  -d "{
    \"assigned_to\": \"worker-main\",
    \"project\": \"${WORK_PROJECT}\",
    \"source\": \"bootstrap\",
    \"summary\": \"Quickstart walkthrough task\",
    \"task_id\": \"${TASK_ID}\"
  }"
```

Then confirm the task reached `completed`:

```bash
curl -fsS "http://127.0.0.1:${DATACORE_HTTP_PORT}/api/v1/tasks?project=${WORK_PROJECT}&task_id=${TASK_ID}&status=all&limit=10" \
  -H "Authorization: Bearer ${DATACORE_HTTP_API_KEY}"
```

## Observability check

Coordinator proof is visible from Runtime alone:

```bash
curl -fsS "http://127.0.0.1:${DATACORE_HTTP_PORT}/api/v1/events?project=${WORK_PROJECT}&limit=20" \
  -H "Authorization: Bearer ${DATACORE_HTTP_API_KEY}"
```

For the quickstart task you should see:

- `coordination_claimed`
- `coordination_dispatched`
- `task_complete`

Check the component probes directly:

```bash
curl -fsS "http://127.0.0.1:${DATACORE_HTTP_PORT}/health"
curl -fsS "http://127.0.0.1:${DATACORE_HTTP_PORT}/ready"
curl -fsS "http://127.0.0.1:${COORDINATOR_HTTP_PORT:-44110}/health"
curl -fsS "http://127.0.0.1:${COORDINATOR_HTTP_PORT:-44110}/ready"
```

## Tear down

```bash
docker compose -f deploy/compose/docker-compose.coordinator.yml --profile coordinator down -v --remove-orphans
```

## Executable proof

The same green path is executable:

```bash
DATACORE_PROOF_PROJECT=operator-selected-proof-project bun run quickstart-proof
```

That script bootstraps the stack, creates a real task, waits for
completion, asserts the Runtime audit trail, checks Coordinator health
and readiness, and then tears the stack down again.
