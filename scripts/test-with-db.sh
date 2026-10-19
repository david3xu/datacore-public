#!/usr/bin/env bash
# Run the full test suite against a fresh throwaway Postgres.
#
# The DB-backed integration suites are NOT idempotent across runs
# (proven 2026-06-12: rerunning against a used database produces ~10
# false failures in Coordinator audit and identity-claim tests), so this
# script always recreates the container. This is the canonical local CI
# lane; release must not proceed while it is red.
set -euo pipefail

CONTAINER_NAME="${DATACORE_TEST_DB_CONTAINER:?set DATACORE_TEST_DB_CONTAINER (e.g. datacore-test-pg)}"
HOST_PORT="${DATACORE_TEST_DB_PORT:?set DATACORE_TEST_DB_PORT (e.g. 5499)}"
PG_IMAGE="${DATACORE_TEST_DB_IMAGE:?set DATACORE_TEST_DB_IMAGE (e.g. postgres:16-alpine)}"

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
cd "$ROOT_DIR"

if ! command -v bun >/dev/null 2>&1; then
  echo "bun is not on PATH; add \$HOME/.bun/bin (see docs/operations/install-to-usage-guide.md)" >&2
  exit 1
fi

PASSWORD=$(openssl rand -hex 16)

cleanup() { docker rm -f "$CONTAINER_NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup

docker run -d --name "$CONTAINER_NAME" \
  -e POSTGRES_PASSWORD="$PASSWORD" \
  -p "127.0.0.1:${HOST_PORT}:5432" "$PG_IMAGE" >/dev/null

for _ in $(seq 1 30); do
  docker exec "$CONTAINER_NAME" pg_isready -U postgres >/dev/null 2>&1 && break
  sleep 1
done
docker exec "$CONTAINER_NAME" pg_isready -U postgres >/dev/null

export DATACORE_TEST_DATABASE_URL="postgres://postgres:${PASSWORD}@127.0.0.1:${HOST_PORT}/postgres"
exec bun test "$@"
