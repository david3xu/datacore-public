#!/bin/sh
set -eu
LOCAL_LOOPBACK_HOST=127.0.0.1

ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
PLATFORM_ROOT=$(CDPATH= cd -- "$ROOT_DIR/../.." && pwd)
COMPOSE_DIR="$ROOT_DIR/deploy/compose"
COMPOSE_FILE="deploy/compose/docker-compose.coordinator.yml"
BOOTSTRAP_SCRIPT="$COMPOSE_DIR/bootstrap-coordinator.sh"
COMPOSE_IMAGE="docker/compose-bin@sha256:6d7c88928df9682427c7d5d0107be041e499c0f5a46760b2330274d1173faa48"

compose_cmd() {
  if docker compose version >/dev/null 2>&1; then
    docker compose "$@"
    return
  fi
  if command -v docker-compose >/dev/null 2>&1; then
    docker-compose "$@"
    return
  fi
  docker run --rm \
    --entrypoint /docker-compose \
    -v /var/run/docker.sock:/var/run/docker.sock \
    -v "$PLATFORM_ROOT":/workspace \
    -w /workspace/services/coordinator \
    "$COMPOSE_IMAGE" "$@"
}

cleanup() {
  status=$?
  # On failure, show what the stack said before it is torn down. Without this a
  # Coordinator that crashed at start left CI with only "Unable to connect".
  if [ "$status" -ne 0 ]; then
    echo "--- quickstart proof failed (exit $status); container state and recent logs ---" >&2
    compose_cmd -f "$COMPOSE_FILE" --profile coordinator ps -a >&2 2>&1 || true
    compose_cmd -f "$COMPOSE_FILE" --profile coordinator logs --no-color --tail 80 >&2 2>&1 || true
  fi
  compose_cmd -f "$COMPOSE_FILE" --profile coordinator down -v --remove-orphans >/dev/null 2>&1 || true
}

wait_for_json() {
  url="$1"
  auth_header="$2"
  label="$3"
  attempts=0
  while [ "$attempts" -lt 30 ]; do
    if response=$(curl -fsS "$url" -H "$auth_header" 2>/dev/null); then
      printf '%s' "$response"
      return 0
    fi
    attempts=$((attempts + 1))
    sleep 2
  done
  echo "Timed out waiting for $label" >&2
  exit 1
}

wait_for_completed_task() {
  url="$1"
  auth_header="$2"
  task_id="$3"
  bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" wait-task-completed \
    --url "$url" \
    --auth-header "$auth_header" \
    --task-id "$task_id" \
    --attempts 30 \
    --interval-ms 2000
}

trap cleanup EXIT

cd "$ROOT_DIR"

if [ -z "${DATACORE_COORDINATOR_AGENT_ID:-}" ]; then
  echo "DATACORE_COORDINATOR_AGENT_ID is required for the Coordinator proof." >&2
  exit 1
fi
if [ -z "${DATACORE_BOOTSTRAP_WORKER_AGENT_ID:-}" ]; then
  echo "DATACORE_BOOTSTRAP_WORKER_AGENT_ID is required for the Coordinator proof." >&2
  exit 1
fi

# Pick free host ports unless the caller chose them. The template defaults
# (43123 Runtime, 44110 Coordinator) are fixed, and on a shared CI runner a
# fixed port can already be taken: b97fefc's run failed before any Datacore
# code ran with "failed to bind host port for 0.0.0.0:44110 ... address already
# in use" (2026-09-24), and passed unchanged on re-run. bootstrap-coordinator.sh
# lets these two variables override the template, and the proof reads the
# resulting .env back below, so every later step follows the chosen ports.
free_port() {
  bun -e 'const s = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }); console.log(s.port); s.stop(true);'
}
if [ -z "${DATACORE_HTTP_PORT:-}" ]; then
  DATACORE_HTTP_PORT=$(free_port)
fi
if [ -z "${COORDINATOR_HTTP_PORT:-}" ]; then
  COORDINATOR_HTTP_PORT=$(free_port)
  # Two probes can return the same just-released port; never hand both
  # services one.
  while [ "$COORDINATOR_HTTP_PORT" = "$DATACORE_HTTP_PORT" ]; do
    COORDINATOR_HTTP_PORT=$(free_port)
  done
fi
export DATACORE_HTTP_PORT COORDINATOR_HTTP_PORT

bash "$BOOTSTRAP_SCRIPT"

set -a
. "$COMPOSE_DIR/.env"
set +a

PROOF_PROJECT="${DATACORE_PROOF_PROJECT:-}"
if [ -z "$PROOF_PROJECT" ]; then
  echo "DATACORE_PROOF_PROJECT is required; choose an explicit proof project." >&2
  exit 1
fi

TASK_ID="quickstart-proof-$(date +%s)"
TASK_PAYLOAD=$(bun -e 'console.log(JSON.stringify({ assigned_to: process.argv[3], project: process.argv[1], source: "bootstrap", summary: "Coordinator proof task", task_id: process.argv[2] }));' "$PROOF_PROJECT" "$TASK_ID" "$DATACORE_BOOTSTRAP_WORKER_AGENT_ID")
PROOF_PROJECT_QUERY=$(bun -e 'console.log(encodeURIComponent(process.argv[1]));' "$PROOF_PROJECT")

curl -fsS -X POST "http://${LOCAL_LOOPBACK_HOST}:${DATACORE_HTTP_PORT}/api/v1/tasks" \
  -H "Authorization: Bearer ${DATACORE_HTTP_API_KEY}" \
  -H "Content-Type: application/json" \
  -d "$TASK_PAYLOAD" >/dev/null

TASKS_JSON=$(wait_for_completed_task \
  "http://${LOCAL_LOOPBACK_HOST}:${DATACORE_HTTP_PORT}/api/v1/tasks?project=${PROOF_PROJECT_QUERY}&task_id=${TASK_ID}&status=all&limit=10" \
  "Authorization: Bearer ${DATACORE_HTTP_API_KEY}" \
  "${TASK_ID}")

printf '%s' "$TASKS_JSON" | bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" assert-task-completed \
  --task-id "$TASK_ID"

EVENTS_JSON=$(curl -fsS \
  "http://${LOCAL_LOOPBACK_HOST}:${DATACORE_HTTP_PORT}/api/v1/events?project=${PROOF_PROJECT_QUERY}&limit=20" \
  -H "Authorization: Bearer ${DATACORE_HTTP_API_KEY}")

printf '%s' "$EVENTS_JSON" | bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" assert-required-task-events \
  --task-id "$TASK_ID" \
  --event-types "coordination_claimed,coordination_dispatched,task_complete"

curl -fsS "http://${LOCAL_LOOPBACK_HOST}:${COORDINATOR_HTTP_PORT}/health" >/dev/null
curl -fsS "http://${LOCAL_LOOPBACK_HOST}:${COORDINATOR_HTTP_PORT}/ready" >/dev/null

printf 'Quickstart proof passed for task %s\n' "$TASK_ID"
