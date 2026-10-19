# Datacore Customer Bundle Guide

This bundle is the simplest supported Datacore install path.

You do not need the source repository.
You do not create `.env` or `docker-compose.yml` yourself.
Both files are already inside this bundle.
The governing customer-use terms are included as `EULA.md`.
The release-specific customer notes are included under `RELEASES/`.

## What you need

- Docker Engine 24+
- access to the configured Datacore runtime image named by `DATACORE_IMAGE`

If your machine already has `docker compose` or `docker-compose`, the
installer will use it.
If not, the installer falls back to the official Docker Compose
container automatically.

If your registry access requires authentication:

```bash
docker login ghcr.io
```

Your vendor or internal platform owner must grant your GitHub principal
access to the private package before that login will authorize image
pulls.

## Install

From this directory:

```bash
chmod +x install-datacore.sh
./install-datacore.sh
```

The installer will:

- create `.env` from `.env.example` if needed
- generate the required secrets automatically
- keep the bundled `docker-compose.yml` in place
- start Postgres and Datacore with `docker compose up -d`

The governing customer-use terms for the commercial artifact are in
`EULA.md` in this same bundle.

## Verify

```bash
curl http://localhost:43123/health
curl http://localhost:43123/ready
```

Expected health shape:

```json
{
  "status": "ok",
  "service": "datacore",
  "version": "__DATACORE_VERSION__"
}
```

## MCP endpoint

```text
http://localhost:43123/mcp
```

The installer writes `DATACORE_HTTP_API_KEY` into `.env` as a bootstrap /
legacy shared credential. Normal clients should use per-agent tokens created
from the running container:

```bash
docker compose exec datacore /app/datacore agent-create \
  --agent-id demo-agent \
  --scopes events:read,events:write,tasks:write
```

The command prints the token once. Store it in your secret manager, then use
that per-agent token as the MCP or HTTP bearer credential for that client.

Concrete Runtime connection examples for currently published client
shapes are in `docs/operations/runtime-mcp-connection-kit.md`. That kit
currently ships explicit examples for Gemini CLI and Cursor, plus an
executable cutover-readiness proof.

## Keep this file private

`.env` contains working credentials. Do not share it.
