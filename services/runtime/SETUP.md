# Datacore Setup

For the supported staging-shell platform workflow during migration, use
the root docs in `datacore-platform/` first. This file remains the
Runtime-local setup guide inside the imported service tree.

This guide is written from the perspective of a customer installing
**Datacore** in their own environment.

The goal is simple:

> Get Datacore running locally in under 10 minutes, connect Datacore
> clients, and verify the six release-bar capabilities in §6.

---

## 1. What you are installing

Datacore is:

- **MIT-licensed self-hosted software**
- a **customer-run server**
- a **single product** named **Datacore**
- installed first via **Docker Compose**
- backed by a **customer-owned Postgres database**
- exposed through **MCP** and **HTTP**

Datacore is **not**:

- a library you import into your app
- a multi-tenant SaaS
- a vendor-hosted memory service by default

One important distinction:

- **deployment mode** = where Datacore runs (`Local`, `Private`, `Enterprise`)
- **backend choice** = what implements storage/search (`Postgres`, `SQLite`, `Cosmos`, etc.)

For v1, the default quick start pairs **Local** deployment with
**Postgres**, because that is the clearest first-run experience.

---

## 2. Requirements

You need:

- Docker Engine 24+
- access to the Datacore runtime image in the vendor-provided registry path
- one open port for Datacore (`43123` by default)
- no host-exposed Postgres port for the default setup

If the host does not already provide `docker compose` or
`docker-compose`, the bundle installer falls back to the official
Compose container automatically.

Optional for model-backed context features:

- Anthropic API key
- OpenAI or Azure OpenAI credentials

---

## 3. Quick start

This guide assumes you received the release bundle:

```text
datacore-<release-version>-customer-bundle.tar.gz
```

That bundle already contains `.env.example`,
`docker-compose.yml`, `install-datacore.sh`, and the bundle guide.

If you are working from the repository instead of the shipped bundle,
the equivalent repo-local shortcut is:

```bash
bun run init
```

That command generates `.env`, keeps `POSTGRES_PASSWORD` and
`DATACORE_DATABASE_URL` aligned, creates `docker-compose.yml` if
missing, and starts the stack.

### Step 1 — extract the bundle

```bash
tar -xzf datacore-<release-version>-customer-bundle.tar.gz
cd datacore-<release-version>
```

### Step 2 — authenticate to the registry if needed

If your registry access requires authentication, log in before the first
compose start:

```bash
docker login ghcr.io
```

### Step 3 — run the installer

```bash
chmod +x install-datacore.sh
./install-datacore.sh
```

The installer creates `.env` from `.env.example` if needed, generates
the required secrets, and starts Postgres plus Datacore with the bundled
`docker-compose.yml`.

### Step 4 — optional model-provider credentials

If you want model-backed context generation on day one, edit `.env` and
set one of:

- `ANTHROPIC_API_KEY`
- `OPENAI_API_KEY`
- `AZURE_OPENAI_ENDPOINT` + `AZURE_OPENAI_KEY`

Then restart the stack:

```bash
docker compose up -d
```

### Step 5 — verify the service is healthy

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

### Step 6 — verify readiness

```bash
curl http://localhost:43123/ready
```

---

## 4. Connect MCP clients

Datacore exposes a Streamable HTTP MCP endpoint at:

```text
http://localhost:43123/mcp
```

The installer-generated `DATACORE_HTTP_API_KEY` is a bootstrap / legacy
shared credential. Normal MCP and HTTP clients should use per-agent tokens
created from the running runtime:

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

Each command prints one token once. Store those values in your secret manager.
When you use a per-agent token, any write request `source` must match that
agent ID unless a Coordinator or Gateway is forwarding identity with the
`forward_identity` scope.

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

Once connected, your clients should be able to:

1. append events to shared memory
2. search prior events
3. request warm-start context
4. read projected facts derived from decisions and lessons
5. create, update, and list tasks for handoff

---

## 5. First-value walkthrough

### Shared memory

Write one event:

```bash
curl -X POST http://localhost:43123/api/v1/events \
  -H "Authorization: Bearer YOUR_DEMO_AGENT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "source": "demo-agent",
    "type": "note",
    "content": "Customer checkout workflow fails on retry after payment timeout."
  }'
```

### Search / audit trail

Search for it:

```bash
curl "http://localhost:43123/api/v1/search?q=payment%20timeout" \
  -H "Authorization: Bearer YOUR_DEMO_AGENT_TOKEN"
```

Then verify the same event through the bounded operator-facing audit
read:

```bash
curl "http://localhost:43123/api/v1/events?source=demo-agent&type=note&limit=5" \
  -H "Authorization: Bearer YOUR_DEMO_AGENT_TOKEN"
```

### Warm-start context

Ask Datacore to assemble context for a new agent session:

```bash
curl -X POST http://localhost:43123/api/v1/warm-start \
  -H "Authorization: Bearer YOUR_CLAUDE_CODE_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "agent": "claude-code",
    "project": "checkout"
  }'
```

### Task handoff

Create a task for another agent:

```bash
curl -X POST http://localhost:43123/api/v1/tasks \
  -H "Authorization: Bearer YOUR_DEMO_AGENT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "task_id": "checkout-retry-fix",
    "summary": "Investigate checkout retry behavior after payment timeout.",
    "assigned_to": "review-agent"
  }'
```

Then have a second agent claim progress on it:

```bash
curl -X PATCH http://localhost:43123/api/v1/tasks/checkout-retry-fix \
  -H "Authorization: Bearer YOUR_REVIEW_AGENT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "source": "review-agent",
    "status": "in_progress",
    "content": "Reproduced the timeout path and started tracing the retry branch."
  }'
```

Finally, verify the shared task state:

```bash
curl "http://localhost:43123/api/v1/tasks?assigned_to=review-agent" \
  -H "Authorization: Bearer YOUR_REVIEW_AGENT_TOKEN"
```

If these interactions feel obvious, Datacore is on the right
product path.

---

## 6. Release-bar checklist

Datacore is successfully installed when you can check off all six.
These are the six capabilities any Datacore deployment must satisfy:

- [ ] Installed Datacore without vendor engineering help
- [ ] Connected at least two MCP clients to the same runtime
- [ ] Written events and recovered them via search
- [ ] Warm-started a fresh agent with useful prior context
- [ ] Handed off a task through shared task state
- [ ] Verified prompts, memory, logs, and secrets stay in your infrastructure

If any box is unchecked, stop and resolve it before wiring Datacore
into production work.

The release bar is executable, not just prose.

Run it locally against a fresh image:

```bash
docker build -f services/runtime/Dockerfile -t datacore:dev .
DATACORE_RB_IMAGE=datacore:dev bun run release-bar
```

The repository also carries the same proof in CI at root
`.github/workflows/runtime-release-bar.yml`. Both paths exercise the six boxes
against the same shipped runtime surface.

---

## 7. Default deployment model

The default local deployment has two containers:

1. **`datacore`** — the product runtime
2. **`postgres`** — customer-owned primary data store

That is the intended v1 experience:

- one product container
- one database
- one MCP endpoint
- one HTTP endpoint
- one uncommon default product port (`43123`)

No cloud account, no vendor custody, no extra control plane required.

---

## 8. Files you should care about

| File | Why it matters |
| --- | --- |
| `.env` | your Datacore configuration |
| `docker-compose.yml` | your local/private deployment entrypoint |
| `EULA.md` | the MIT license terms for this source snapshot |
| `RELEASES/<version>.md` | release-specific governing-term pointers and posture |
| `deploy/compose/docker-compose.example.yml` | reference deployment |
| `docs/architecture/DIRECTORY.md` | repo structure and module boundaries |

---

## 9. Production direction

Once local setup works, the next deployment path is:

1. move Postgres to a customer-managed database
2. keep Datacore in the customer's VPC or tenant
3. attach customer-managed model credentials
4. put the HTTP/MCP endpoint behind the customer's ingress

That keeps the product aligned with the privacy-first, customer-hosted
positioning.
