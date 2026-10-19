# Gateway Quickstart

Within `datacore-platform/`, the supported staging-shell operator path
is the root compose/bootstrap/proof flow. This quickstart remains the
Gateway-local topology guide inside the imported service tree.

This is the operator path for the current **Runtime + Gateway** tuple
from the imported Gateway service tree in
`datacore-platform/services/gateway/`.

It uses:

- one bundled Postgres container
- one Runtime image or the repo-local Runtime source tree at `../runtime`
- one locally built Gateway image from this repo
- one bundled OpenAI-compatible stub provider

The current tuple is **`supported`** at externally tagged Runtime
**`v0.1.14`** (2026-05-31). In-tree Runtime release head is **`0.1.65`**;
compatibility rows are not auto-promoted to the release head.

## Requirements

- Docker Engine 24+
- `docker compose` or `docker-compose`
- `python3`
- either:
  - a declared released Runtime image via `DATACORE_RUNTIME_COMPAT_IMAGE`
    or the compatibility manifest, or
  - the repo-local Runtime source tree at `../runtime` (default
    pre-release fallback), or
  - `DATACORE_RUNTIME_SOURCE_DIR` set explicitly

## Files

- Compose stack:
  [deploy/compose/docker-compose.gateway.yml](../../deploy/compose/docker-compose.gateway.yml)
- Runtime env template:
  [deploy/compose/.env.example](../../deploy/compose/.env.example)
- Gateway env template:
  [deploy/compose/gateway.env.example](../../deploy/compose/gateway.env.example)
- Quickstart policy:
  [deploy/compose/policy.quickstart.json](../../deploy/compose/policy.quickstart.json)
- Bootstrap helper:
  [deploy/compose/bootstrap-gateway.sh](../../deploy/compose/bootstrap-gateway.sh)

## Boot the stack

From `datacore-platform/services/gateway/`:

```bash
cp deploy/compose/.env.example deploy/compose/.env
bash deploy/compose/bootstrap-gateway.sh
```

The bootstrap helper:

- generates Runtime secrets in `deploy/compose/.env` if the template
  still contains placeholders
- uses `DATACORE_RUNTIME_IMAGE` when supplied, otherwise defaults
  pre-release builds to the repo-local `../runtime` tree
- keeps `POSTGRES_PASSWORD` and `DATACORE_DATABASE_URL` aligned
- starts Postgres and Runtime
- creates a real Gateway Runtime token with `events:write` and
  `forward_identity`
- creates a real caller token for `agent-alpha`
- writes `deploy/compose/gateway.env`
- starts the stub provider and Gateway with the `gateway` compose
  profile

## First-request green path

Issue one allowed request:

```bash
source deploy/compose/.env
: "${DATACORE_WORK_PROJECT:?DATACORE_WORK_PROJECT must name the operator-selected project}"

curl -fsS -X POST "http://127.0.0.1:${GATEWAY_HTTP_PORT}/v1/requests" \
  -H "Authorization: Bearer ${GATEWAY_CALLER_TOKEN}" \
  -H "Content-Type: application/json" \
  -d "$(bun -e 'console.log(JSON.stringify({ input: "Say hello from Gateway.", model: "gpt-4o-mini", project: process.argv[1], provider: "openai-compatible", request_id: "gateway-allow-1" }));' "$DATACORE_WORK_PROJECT")"
```

Then confirm Runtime captured the evidence:

```bash
curl -fsS "http://127.0.0.1:${DATACORE_HTTP_PORT}/api/v1/events?project=$(bun -e 'console.log(encodeURIComponent(process.argv[1]));' "$DATACORE_WORK_PROJECT")&limit=20" \
  -H "Authorization: Bearer ${DATACORE_HTTP_API_KEY}"
```

For the allowed request you should see:

- `gateway_request_recorded`
- `gateway_usage_recorded`

## Deny-path check

Issue the same request with a model that is not on the allowlist:

```bash
curl -sS -X POST "http://127.0.0.1:${GATEWAY_HTTP_PORT}/v1/requests" \
  -H "Authorization: Bearer ${GATEWAY_CALLER_TOKEN}" \
  -H "Content-Type: application/json" \
  -d "$(bun -e 'console.log(JSON.stringify({ input: "This should be denied.", model: "gpt-4.1", project: process.argv[1], provider: "openai-compatible", request_id: "gateway-deny-1" }));' "$DATACORE_WORK_PROJECT")"
```

That request should return `403`, and Runtime should show
`gateway_policy_denied`.

## Component probes

```bash
curl -fsS "http://127.0.0.1:${DATACORE_HTTP_PORT}/health"
curl -fsS "http://127.0.0.1:${DATACORE_HTTP_PORT}/ready"
curl -fsS "http://127.0.0.1:${GATEWAY_HTTP_PORT}/health"
curl -fsS "http://127.0.0.1:${GATEWAY_HTTP_PORT}/ready"
```

## Tear down

```bash
docker compose -f deploy/compose/docker-compose.gateway.yml --profile gateway down -v --remove-orphans
```

## Executable proof

The same path is executable:

```bash
bun run quickstart-proof
```

That script boots the stack, runs one allowed request and one denied
request, asserts the Runtime audit trail, checks Gateway health and
readiness, and then tears the stack down again.
