# Credential Rotation

Datacore currently supports **controlled-restart** credential rotation.
It does not support live zero-downtime credential hot-reload.

This repo carries the executable proof for the shipped compose path:

```bash
bun run rotate-proof
```

The proof:

1. boots the customer compose stack
2. populates the same release-bar corpus the customer guide uses
3. rotates `DATACORE_HTTP_API_KEY`
4. rotates `DATACORE_ENCRYPTION_KEY`
5. rotates `POSTGRES_PASSWORD`
6. after each rotation, restarts the runtime and proves health plus
   preserved data

## Downtime bound

On the shipped Docker Compose deployment on a healthy local Docker host,
the runtime should return to `GET /ready` within **45 seconds** of the
controlled restart for each rotation step.

That bound is asserted by `bun run rotate-proof`.

## What each credential does today

| Credential | Current role | Rotation consequence |
| --- | --- | --- |
| `DATACORE_HTTP_API_KEY` | Bootstrap / legacy shared bearer token for HTTP and MCP access | Clients still using the shared bootstrap key must reconnect with the new token after restart. Old token must stop working. |
| `POSTGRES_PASSWORD` | Password embedded in `DATACORE_DATABASE_URL` for the runtime's Postgres connection | Must be changed both in `.env` and in the live Postgres role. Changing `.env` alone is insufficient. |
| `DATACORE_ENCRYPTION_KEY` | HMAC key protecting stored per-agent token digests | Existing per-agent tokens stop verifying after rotation. After restart, operators must revoke and recreate active agent credentials, then redistribute the new tokens. |

## Runbook

### 1. Back up first

Before rotating any credential:

```bash
DATACORE_BR_PROJECT=<operator-selected-project> bun run backup-restore-proof
```

Or use your normal Postgres backup procedure from
[backup-and-restore.md](backup-and-restore.md).

### 2. Rotate `DATACORE_HTTP_API_KEY`

From the install directory that contains your live `.env`:

```bash
docker run --rm -v "$PWD:/workspace" ${DATACORE_IMAGE} \
  rotate-key --key DATACORE_HTTP_API_KEY --env-file /workspace/.env
docker compose stop datacore
docker compose up -d datacore
```

Verify:

```bash
curl http://localhost:43123/ready
```

Then reconnect MCP/HTTP clients using the new token from `.env`.

Per-agent tokens created with `agent-create` are unaffected by
`DATACORE_HTTP_API_KEY` rotation.

### 3. Rotate `DATACORE_ENCRYPTION_KEY`

```bash
docker run --rm -v "$PWD:/workspace" ${DATACORE_IMAGE} \
  rotate-key --key DATACORE_ENCRYPTION_KEY --env-file /workspace/.env
docker compose stop datacore
docker compose up -d datacore
```

Current meaning:

- no event or fact payload is re-encrypted
- stored per-agent token digests are keyed by `DATACORE_ENCRYPTION_KEY`
- after restart, previously issued per-agent tokens no longer verify
- operators must revoke and recreate active agent credentials

Recommended follow-up after the restart:

```bash
docker compose exec datacore /app/datacore agent-list
docker compose exec datacore /app/datacore agent-revoke --agent-id <agent-id>
docker compose exec datacore /app/datacore agent-create \
  --agent-id <agent-id> \
  --scopes <comma-separated-scopes>
```

Repeat the revoke/create pair for each active agent credential and update
client secret stores with the newly printed tokens.

### 4. Rotate `POSTGRES_PASSWORD`

Step A: rewrite `.env` with the shipped CLI:

```bash
docker run --rm -v "$PWD:/workspace" ${DATACORE_IMAGE} \
  rotate-key --key POSTGRES_PASSWORD --env-file /workspace/.env
```

Step B: apply the same new password to the live Postgres role:

```bash
NEW_PG_PASSWORD="$(grep '^POSTGRES_PASSWORD=' .env | cut -d= -f2-)"
docker exec datacore-postgres \
  psql -U datacore -d datacore \
  -c "ALTER USER datacore WITH PASSWORD '${NEW_PG_PASSWORD}'"
```

Step C: restart the runtime so it reconnects using the new
`DATACORE_DATABASE_URL`:

```bash
docker compose stop datacore
docker compose up -d datacore
```

Notes:

- For the bundled compose deployment, restarting the Postgres container
  is not required for the password change itself.
- The important step is altering the live Postgres role password.
  Changing `.env` alone does not rotate the database credential.

## What to verify after each rotation

1. `curl http://localhost:43123/ready` returns `200`
2. one known event is still searchable
3. one known task is still readable
4. new writes still succeed

`bun run rotate-proof` automates exactly those checks.
