#!/usr/bin/env bash
# Daily hot database backup with restore verification.
#
# Written after the 2026-08-09 concurrent-writer incident. Recovery succeeded with
# zero data loss, but only because the WAL happened to be intact. The newest
# backup on the host was eight weeks old and `archive_mode` was `off`, so there
# was no point-in-time path either.
#
# ## Why this exists alongside backup-datacore-local.sh
#
# These are not duplicates and neither replaces the other.
#
#   backup-datacore-local.sh  cold, whole-install. Stops runtime, coordinator,
#                             gateway, provider and postgres, tars the data
#                             directory plus config and generated/ (which holds
#                             minted tokens that are NOT regenerable), and
#                             deliberately leaves the stack stopped because it is
#                             built for pre-upgrade use. Not schedulable: a daily
#                             run would take the platform down and leave it down.
#
#   this script               hot, database only. No downtime, no stack stop.
#                             Covers the irreplaceable and constantly-changing
#                             thing, which is the event log. Safe to schedule.
#
# Run the cold one before upgrades and VM moves. Run this one every day.
#
# ## Design decisions, each traceable to the incident
#
#   1. VERIFY BY RESTORING. A dump that exits 0 is not a backup. On 2026-08-09 a
#      1.2MB dump sat on disk for some time before anyone confirmed it restored.
#      This script restores every dump into a throwaway container and asserts a
#      row count before declaring success.
#
#      A logical restore also re-executes DDL, so this doubles as proof the backup
#      path cannot carry forward the physical catalog-index divergence that the
#      incident produced. See docs/operations/postgres-recovery-runbook.md.
#
#   2. REFUSE TO RUN AGAINST AN UNHEALTHY DATABASE. A dump taken while Postgres is
#      crash-looping or mid-recovery can succeed and capture nothing useful.
#      Exit non-zero without writing an artifact, so a failure looks like a
#      failure rather than like a small file.
#
#   3. NEVER OVERWRITE THE PREVIOUS GOOD BACKUP. Artifacts are timestamped and
#      retained. A single rolling file means one bad run destroys the fallback.
#
#   4. PIN THE COMPOSE PROJECT NAME. An unpinned `docker compose` invocation is
#      what caused the incident: Compose derived a different project name and
#      bind-mounted the same host data directory into a second Postgres.
#
# Exit codes: 0 verified, 1 configuration error, 2 database unhealthy,
# 3 dump failed, 4 restore verification failed.
set -euo pipefail

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")" && pwd)
BUNDLE_DIR="${DATACORE_LOCAL_BUNDLE_DIR:-$SCRIPT_DIR}"

if [ ! -f "$BUNDLE_DIR/.env" ]; then
  echo "Missing $BUNDLE_DIR/.env. Run ./install-datacore-local.sh first." >&2
  exit 1
fi

# shellcheck disable=SC1091
set -a
. "$BUNDLE_DIR/.env"
set +a

: "${DATACORE_HOME:?DATACORE_HOME must be set in .env}"

COMPOSE_PROJECT="${DATACORE_COMPOSE_PROJECT:-datacore-local}"
PG_SERVICE="${DATACORE_POSTGRES_SERVICE:-postgres}"
PG_USER="${DATACORE_POSTGRES_USER:-datacore}"
PG_DB="${DATACORE_POSTGRES_DB:-datacore}"
BACKUP_DIR="${DATACORE_DB_BACKUP_DIR:-$DATACORE_HOME/backups}"
RETAIN_COUNT="${DATACORE_DB_BACKUP_RETAIN_COUNT:-14}"
VERIFY_MIN_EVENTS="${DATACORE_DB_BACKUP_VERIFY_MIN_EVENTS:-1}"
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
ARTIFACT_NAME="datacore-db-$STAMP.dump"
ARTIFACT="$BACKUP_DIR/$ARTIFACT_NAME"

log() { printf '[datacore-db-backup %s] %s\n' "$STAMP" "$*"; }

# Decision 4: always pinned.
compose() {
  docker compose -p "$COMPOSE_PROJECT" -f "$BUNDLE_DIR/docker-compose.yml" "$@"
}

mkdir -p "$BACKUP_DIR"

# Decision 2: refuse rather than produce a misleading artifact.
if ! compose exec -T "$PG_SERVICE" pg_isready -U "$PG_USER" -d "$PG_DB" >/dev/null 2>&1; then
  log "postgres is not accepting connections; refusing to write a backup"
  exit 2
fi

log "dumping $PG_DB"
if ! compose exec -T "$PG_SERVICE" pg_dump -Fc -U "$PG_USER" -d "$PG_DB" > "$ARTIFACT"; then
  log "pg_dump failed"
  rm -f "$ARTIFACT"
  exit 3
fi

if [ ! -s "$ARTIFACT" ]; then
  log "dump produced an empty artifact"
  rm -f "$ARTIFACT"
  exit 3
fi

# Decision 1: restore-verify, never trust exit 0 alone.
log "verifying by restore"
if ! "$SCRIPT_DIR/verify-db-backup.sh" "$ARTIFACT" "$VERIFY_MIN_EVENTS"; then
  log "restore verification FAILED; artifact retained for inspection at $ARTIFACT"
  exit 4
fi

# Decision 3: prune only after a verified success, oldest first, newest always kept.
if [ "$RETAIN_COUNT" -gt 0 ]; then
  find "$BACKUP_DIR" -maxdepth 1 -name 'datacore-db-*.dump' -type f \
    | sort -r \
    | tail -n "+$((RETAIN_COUNT + 1))" \
    | while IFS= read -r stale; do
        log "pruning $stale"
        rm -f "$stale"
      done
fi

log "verified backup complete: $ARTIFACT"
