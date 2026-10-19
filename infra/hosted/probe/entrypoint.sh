#!/usr/bin/env bash
# G7 co-located latency probe. Implements the contract in infra/README.md
# "The probe image's contract": run Runtime against fresh throwaway secrets,
# mint one token, measure, tear the tables down. Never touches anything
# real in the database DATACORE_DATABASE_URL names -- that variable is read
# once, to derive the server connection, and reassigned locally before
# Runtime ever starts.
#
# Design note, 2026-08-10. The original design created a fresh scratch
# database per run. From this specific network path -- the Postgres
# firewall's "Allow public access from Azure services" rule, which Container
# Apps needs since a Consumption-profile environment has no fixed,
# individually-allowlistable outbound IP -- a newly created database was
# never observed to become connectable, tested up to a 400s wait (three
# full job runs, each failing at exactly its window's edge, never early:
# 90s, 180s, then 400s). That rules out propagation lag; something about
# that access path never learns of a database created after the connection
# was established. Root cause not identified past that. The same server's
# `postgres` maintenance database was reachable via every path tested all
# session, including this one, so this version runs Runtime directly
# against it and cleans up by dropping the tables schema.sql creates, not
# the database. Revisit the scratch-database design if this access path
# stops being necessary (e.g. once Phase 2's VPN Gateway replaces the
# public-access posture entirely).
set -euo pipefail

: "${DATACORE_DATABASE_URL:?DATACORE_DATABASE_URL must be set, from Key Vault via the job managed identity}"

ADMIN_URL="$DATACORE_DATABASE_URL"
SERVER_URL=$(echo "$ADMIN_URL" | sed -E 's#(/[^/?]+)(\?.*)?$#/postgres\2#')
RUNTIME_PID=""

# Order matters: CASCADE on the tables takes the trigger, view, and indexes
# that depend on them; the function is standalone and dropped separately.
DROP_SQL="DROP TABLE IF EXISTS dispatch_intent_claims, executor_capability_projections, task_leases, agents, projected_facts, events CASCADE; DROP FUNCTION IF EXISTS datacore_prevent_event_mutation() CASCADE;"

cleanup() {
  if [ -n "$RUNTIME_PID" ]; then
    kill "$RUNTIME_PID" 2>/dev/null || true
    wait "$RUNTIME_PID" 2>/dev/null || true
  fi
  echo "[probe] dropping the tables this run created in postgres"
  PGSSLROOTCERT=system psql "$SERVER_URL" -v ON_ERROR_STOP=1 -c "$DROP_SQL" || true
}
trap cleanup EXIT

export DATACORE_DATABASE_URL="$SERVER_URL"
export DATACORE_ENCRYPTION_KEY
DATACORE_ENCRYPTION_KEY=$(head -c 32 /dev/urandom | base64)
export DATACORE_HTTP_API_KEY
DATACORE_HTTP_API_KEY=$(head -c 32 /dev/urandom | base64)
export DATACORE_HTTP_PORT="${DATACORE_HTTP_PORT:-43123}"

cd /app/services/runtime

AGENT_ID="g7-probe-$$"
echo "[probe] minting agent $AGENT_ID"
AGENT_JSON=$(bun run src/index.ts agent-create --agent-id "$AGENT_ID" --scopes events:write,events:read)
TOKEN=$(echo "$AGENT_JSON" | bun -e 'const d = JSON.parse(await Bun.stdin.text()); console.log(d.token);')

echo "[probe] starting Runtime against postgres (schema tables only, not the datacore database)"
bun run src/index.ts &
RUNTIME_PID=$!

echo "[probe] waiting for /ready"
i=0
until curl -fsS "http://127.0.0.1:${DATACORE_HTTP_PORT}/ready" >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -ge 30 ]; then
    echo "[probe] Runtime never became ready"
    exit 1
  fi
  sleep 1
done

echo "[probe] running G7 against the co-located target, defaults (this IS the topology they were written for)"
cd /app
set +e
DATACORE_RUNTIME_URL="http://127.0.0.1:${DATACORE_HTTP_PORT}" \
DATACORE_TOKEN="$TOKEN" \
DATACORE_PROOF_SOURCE="$AGENT_ID" \
  bash proofs/append-latency/run.sh
G7_EXIT=$?
set -e

echo "[probe] G7 exit code: $G7_EXIT"
exit "$G7_EXIT"
