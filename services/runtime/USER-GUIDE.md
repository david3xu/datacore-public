# Datacore User Guide

For the supported staging-shell platform workflow during migration, use
the root docs in `datacore-platform/` first. This guide remains the
Runtime-local product/operator guide inside the imported service tree.

This is the single end-to-end guide for a fresh Datacore install.

The normal customer path is the **customer bundle**.
It is a release artifact named:

```text
datacore-<release-version>-customer-bundle.tar.gz
```

It includes:

- `.env.example`
- `docker-compose.yml`
- `install-datacore.sh`
- `EULA.md`
- a copy of the bundle guide

You do not need the source repository.
You do not need to write `.env` or `docker-compose.yml` by hand.

After you extract the bundle, your install is:

```bash
docker login ghcr.io   # if required
chmod +x install-datacore.sh
./install-datacore.sh
```

The installer creates `.env` from `.env.example`, generates the required
secrets, and starts Datacore plus Postgres with the bundled
`docker-compose.yml`.

The MIT terms are in `LICENSE` and the compatibility file `EULA.md`.

Use this document if you want to:

- install Datacore from scratch
- connect MCP or HTTP clients
- verify it is working
- run the first shared-memory, warm-start, and task-handoff flows

Datacore is **MIT-licensed self-hosted software**. You run it in your
own environment; it is not a SaaS service and not a library.

## 1. What you are installing

Datacore gives multiple agents one shared substrate for:

- shared memory
- search and audit trail
- warm-start context
- task coordination and handoff

The default deployment is:

- one `datacore` container
- one Postgres container
- one HTTP/MCP port, default `43123`

## 2. What you need

Before you start, make sure you have:

- Docker Engine 24+
- access to the Datacore runtime image in the vendor-provided registry path
- one free local port, `43123` by default

If your machine does not already provide `docker compose` or
`docker-compose`, the bundled installer falls back to the official
Compose container automatically.

If your registry access requires authentication:

```bash
docker login ghcr.io
```

Registry authentication depends on the image selected by the operator.
This source snapshot does not assume access to an existing private registry.

## 3. Fresh install

This guide assumes you received the customer bundle from your vendor or
internal platform team.

1. Extract the bundle:

```bash
tar -xzf datacore-<release-version>-customer-bundle.tar.gz
cd datacore-<release-version>
```

2. Run the installer:

```bash
chmod +x install-datacore.sh
./install-datacore.sh
```

3. The installer writes working secrets into `.env` and starts the
   stack with the bundled `docker-compose.yml`.

If you need optional model-provider credentials later, edit `.env` and
set `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, or the Azure OpenAI values,
then run `docker compose up -d` again from the same directory.

## 4. Verify health

Check liveness:

```bash
curl http://localhost:43123/health
```

Expected shape:

```json
{
  "status": "ok",
  "service": "datacore",
  "version": "<runtime-version>"
}
```

Check readiness:

```bash
curl http://localhost:43123/ready
```

If `/health` is `ok` and `/ready` returns `200`, the runtime is up.

## 5. Connect clients

### MCP clients

Datacore exposes MCP at:

```text
http://localhost:43123/mcp
```

The installer-generated `DATACORE_HTTP_API_KEY` is the bootstrap / legacy
shared credential. Normal clients should mint per-agent tokens from the
running runtime and use those instead:

```bash
docker compose exec datacore /app/datacore agent-create \
  --agent-id demo-agent \
  --scopes events:read,events:write,tasks:write

docker compose exec datacore /app/datacore agent-create \
  --agent-id claude-code \
  --scopes events:read

docker compose exec datacore /app/datacore agent-create \
  --agent-id review-agent \
  --scopes tasks:read,tasks:write
```

Each command prints one token once. Keep it outside the repo. With a
per-agent token, write payloads must use a `source` that matches that
agent ID.

Example MCP client configuration:

```json
{
  "mcpServers": {
    "datacore": {
      "type": "streamable-http",
      "url": "http://localhost:43123/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_DEMO_AGENT_TOKEN"
      }
    }
  }
}
```

Concrete Runtime connection examples for currently published client
shapes are in
[docs/operations/runtime-mcp-connection-kit.md](docs/operations/runtime-mcp-connection-kit.md).
That kit currently ships explicit examples for Gemini CLI and Cursor,
plus an executable cutover-readiness proof. It also documents which
clients are still pending a dedicated Runtime snippet.

### HTTP clients

HTTP endpoints use the same bearer-token model:

```text
Authorization: Bearer YOUR_AGENT_TOKEN
```

## 6. First working flow

### Step 1: write one memory event

```bash
curl -X POST http://localhost:43123/api/v1/events \
  -H "Authorization: Bearer YOUR_DEMO_AGENT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "source": "demo-agent",
    "type": "note",
    "content": "Checkout retry fails after payment timeout."
  }'
```

### Step 2: search it back

```bash
curl "http://localhost:43123/api/v1/search?q=payment%20timeout" \
  -H "Authorization: Bearer YOUR_DEMO_AGENT_TOKEN"
```

### Step 3: verify audit read

```bash
curl "http://localhost:43123/api/v1/events?source=demo-agent&type=note&limit=5" \
  -H "Authorization: Bearer YOUR_DEMO_AGENT_TOKEN"
```

### Step 4: request warm-start context

```bash
curl -X POST http://localhost:43123/api/v1/warm-start \
  -H "Authorization: Bearer YOUR_CLAUDE_CODE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "agent": "claude-code",
    "project": "checkout"
  }'
```

### Step 5: create and hand off a task

Create the task:

```bash
curl -X POST http://localhost:43123/api/v1/tasks \
  -H "Authorization: Bearer YOUR_DEMO_AGENT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "task_id": "checkout-retry-fix",
    "summary": "Investigate checkout retry after payment timeout.",
    "assigned_to": "review-agent"
  }'
```

Update it from another agent:

```bash
curl -X PATCH http://localhost:43123/api/v1/tasks/checkout-retry-fix \
  -H "Authorization: Bearer YOUR_REVIEW_AGENT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "source": "review-agent",
    "status": "in_progress",
    "content": "Reproduced timeout path and tracing retry branch."
  }'
```

Read the shared state:

```bash
curl "http://localhost:43123/api/v1/tasks?assigned_to=review-agent" \
  -H "Authorization: Bearer YOUR_REVIEW_AGENT_TOKEN"
```

If those five steps work, the main product path is working.

## 7. Optional model-backed context

Warm-start works without an external model provider for local context
assembly. If you want provider-backed context generation, set one of:

- `ANTHROPIC_API_KEY`
- `OPENAI_API_KEY`
- `AZURE_OPENAI_ENDPOINT` and `AZURE_OPENAI_KEY`

Leave them empty if you want zero model-provider egress.

## 8. Basic operations

Stop the stack:

```bash
docker compose down
```

Restart after config changes:

```bash
docker compose up -d
```

See logs:

```bash
docker compose logs -f datacore
```

Check metrics:

```bash
curl http://localhost:43123/metrics
```

## 9. Troubleshooting

If the stack does not start:

- make sure every `change-me-*` value in `.env` was replaced
- make sure `POSTGRES_PASSWORD` matches the password embedded in `DATACORE_DATABASE_URL`
- make sure `DATACORE_IMAGE` points to an image tag you can pull
- make sure you ran `docker login ghcr.io` if registry auth is required

If `/health` works but `/ready` fails:

- wait a few seconds for Postgres to become healthy
- check `docker compose logs -f postgres`
- check `docker compose logs -f datacore`

If MCP clients cannot connect:

- verify the MCP URL is `http://localhost:43123/mcp`
- verify the bearer token matches the issued agent token (or the
  bootstrap `DATACORE_HTTP_API_KEY` if you are still using the legacy path)

## 10. Where to go next

If you need deeper operational detail:

- `SETUP.md` for the detailed install walkthrough
- `docs/operations/backup-and-restore.md` for recovery
- `docs/operations/observability.md` for health, ready, metrics, and log shape
- `docs/operations/release.md` for release verification
- `PRIVACY.md` for custody and data-handling posture
- `SECURITY.md` for vulnerability reporting
