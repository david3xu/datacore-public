# Backup and Restore

Datacore stores all authoritative data in your chosen storage adapter.
Backing up Datacore is backing up that storage.

This repo carries the executable drill for the shipped Postgres path:

```bash
DATACORE_BR_PROJECT=<operator-selected-project> bun run backup-restore-proof
```

The script boots the customer compose stack, writes real runtime data
under the explicit operator-selected proof project, takes a Postgres
dump, restores into a fresh Postgres target, and proves recovery through
the shipped read surfaces.

## What is authoritative, what is not

**Authoritative** (must be backed up):

- The Postgres database — all events, entities, and the search index
- `.env` — your deployment secrets and exact runtime configuration

**Disposable** (does not need routine backup):

- The Datacore container volume — holds only cached artifacts; a fresh
  container rebuilds it from the database
- Log files — operational, not authoritative

Loss of the container volume forces a reindex on next startup but
loses no primary data.

## Postgres backup (default backend)

Recommended approach: `pg_dump` in custom format, written to your
existing backup storage (S3, Azure Blob, tape, NFS, etc.).

```bash
docker exec datacore-postgres \
  pg_dump -U datacore -d datacore --format=custom \
  > datacore-$(date +%Y%m%d-%H%M%S).dump
```

Move the dump file to your normal backup storage.

Automate via cron, systemd timer, or your orchestrator.

## Postgres restore

```bash
# 1. Bring up only Postgres
docker compose up -d postgres

# 2. Restore
docker exec -i datacore-postgres \
  pg_restore -U datacore -d datacore --clean --if-exists \
  < datacore-YYYYMMDD-HHMMSS.dump

# 3. Bring up Datacore
docker compose up -d datacore
```

Datacore will reconnect to the restored database on startup and
continue from the last restored event.

## Verifying a restore

```bash
curl "http://localhost:43123/api/v1/events?limit=1" \
  -H "Authorization: Bearer $DATACORE_AGENT_TOKEN"
```

The response should contain the most recent event from before the
backup. Count-check against your pre-backup event count if you have
one.

If you are verifying with the bootstrap / legacy shared key instead, replace
`$DATACORE_AGENT_TOKEN` with `$DATACORE_HTTP_API_KEY`.

## Upgrade path

Datacore releases are backward-compatible within a major version.
Upgrade is:

```bash
docker compose pull
docker compose up -d
```

Schema migrations run automatically on startup. Expect downtime only
for the container restart window (seconds).

## Disaster recovery

For a full-environment rebuild:

1. Provision a new Docker host
2. Restore `.env` (back up separately; it contains all secrets)
3. Start Postgres: `docker compose up -d postgres`
4. Restore the latest Postgres dump (see above)
5. Start Datacore: `docker compose up -d datacore`
6. Re-point MCP clients at the new endpoint

Runtime state outside the database is disposable.

## Explicitly NOT backed up by this process

- `.env` — back up separately; it holds all your secrets including
  `POSTGRES_PASSWORD`, `DATACORE_ENCRYPTION_KEY`, and
  `DATACORE_HTTP_API_KEY`. Without these, you cannot restart the
  restored deployment with the same credentials and runtime identity.
  In particular, restoring with a different `DATACORE_ENCRYPTION_KEY`
  invalidates previously issued per-agent tokens because their stored
  digests are HMAC-protected with that key.
- Customer-managed model credentials — external to Datacore
- MCP client configurations — live with each client

## Backup cadence recommendation

- **Local mode (single developer)**: daily dump is enough
- **Team / Private deployments**: hourly dump + daily offsite copy
- **Enterprise**: follow your existing Postgres backup policy; Datacore
  adds no special requirements
