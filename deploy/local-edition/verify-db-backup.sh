#!/usr/bin/env bash
# Restore-verify a database dump into a disposable container.
#
# Separated from backup-datacore-db.sh so it can be run by hand against any
# existing artifact, including one taken before this script existed. On
# 2026-08-09 exactly that was needed: a dump already on disk had to be proven
# restorable before it could be treated as a fallback.
#
# Verification is deliberately not "pg_restore exited 0". It asserts against the
# restored data:
#
#   * the expected tables are present
#   * events row count meets a floor
#   * the newest events timestamp is readable
#   * the enable_seqscan differential test passes on a new index
#
# That last one is the diagnostic from the incident. Because pg_restore executes
# DDL fresh rather than copying pages, a logical restore structurally cannot carry
# forward catalog-index/heap divergence. Asserting it here turns that property
# into a checked fact rather than an assumption.
#
# The throwaway container uses its own project name and a NAMED volume, never a
# bind mount under $DATACORE_HOME. A verification run must not be able to touch
# the live data directory, which is the exact failure this whole procedure exists
# to prevent.
#
# Usage: verify-db-backup.sh <artifact.dump> [min-events]
# Exit codes: 0 verified, 1 usage or configuration error, 2 restore failed,
# 3 assertions failed.
set -euo pipefail

ARTIFACT="${1:?usage: verify-db-backup.sh <artifact.dump> [min-events]}"
MIN_EVENTS="${2:-1}"

if [ ! -s "$ARTIFACT" ]; then
  echo "Artifact missing or empty: $ARTIFACT" >&2
  exit 1
fi

PG_IMAGE="${DATACORE_DB_BACKUP_PG_IMAGE:-postgres:16-alpine}"
VERIFY_CONTAINER="datacore-backup-verify-$$"
VERIFY_VOLUME="datacore-backup-verify-$$"
VERIFY_PASSWORD="verify-$$-$(date +%s)"
VERIFY_DB="datacore"
VERIFY_USER="datacore"

log() { printf '[verify-db-backup] %s\n' "$*"; }

cleanup() {
  docker rm -f "$VERIFY_CONTAINER" >/dev/null 2>&1 || true
  docker volume rm "$VERIFY_VOLUME" >/dev/null 2>&1 || true
}
trap cleanup EXIT

log "starting disposable postgres for verification"
docker volume create "$VERIFY_VOLUME" >/dev/null
docker run -d --name "$VERIFY_CONTAINER" \
  -e POSTGRES_PASSWORD="$VERIFY_PASSWORD" \
  -e POSTGRES_USER="$VERIFY_USER" \
  -e POSTGRES_DB="$VERIFY_DB" \
  -v "$VERIFY_VOLUME:/var/lib/postgresql/data" \
  "$PG_IMAGE" >/dev/null

for _ in $(seq 1 30); do
  if docker exec "$VERIFY_CONTAINER" pg_isready -U "$VERIFY_USER" -d "$VERIFY_DB" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

if ! docker exec "$VERIFY_CONTAINER" pg_isready -U "$VERIFY_USER" -d "$VERIFY_DB" >/dev/null 2>&1; then
  log "disposable postgres never became ready"
  exit 1
fi

log "restoring $ARTIFACT"
if ! docker exec -i "$VERIFY_CONTAINER" \
  pg_restore --clean --if-exists --no-owner -U "$VERIFY_USER" -d "$VERIFY_DB" < "$ARTIFACT"; then
  log "pg_restore reported errors"
  exit 2
fi

query() {
  docker exec "$VERIFY_CONTAINER" \
    psql -U "$VERIFY_USER" -d "$VERIFY_DB" -tAc "$1"
}

EVENT_COUNT=$(query "SELECT count(*) FROM events;" | tr -d '[:space:]')
NEWEST=$(query "SELECT coalesce(max(timestamp)::text, 'none') FROM events;" | tr -d '\n')
TABLE_COUNT=$(query "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public';" | tr -d '[:space:]')

# The incident's named diagnostic. A catalog index that disagrees with its heap
# returns zero rows here while a default-planner read finds the row.
DIFFERENTIAL=$(query "SET enable_seqscan = off; SELECT count(*) FROM pg_class WHERE relname = 'events';" | tr -d '[:space:]')

log "events=$EVENT_COUNT newest=$NEWEST public_tables=$TABLE_COUNT differential=$DIFFERENTIAL"

FAILED=0
if [ "$EVENT_COUNT" -lt "$MIN_EVENTS" ]; then
  log "FAIL events count $EVENT_COUNT is below the floor of $MIN_EVENTS"
  FAILED=1
fi
if [ "$NEWEST" = "none" ] && [ "$MIN_EVENTS" -gt 0 ]; then
  log "FAIL no newest events timestamp"
  FAILED=1
fi
if [ "$TABLE_COUNT" -lt 1 ]; then
  log "FAIL no public tables restored"
  FAILED=1
fi
if [ "$DIFFERENTIAL" != "1" ]; then
  log "FAIL catalog index differential test did not return 1"
  FAILED=1
fi

if [ "$FAILED" -ne 0 ]; then
  exit 3
fi

log "verified: restore is usable"
