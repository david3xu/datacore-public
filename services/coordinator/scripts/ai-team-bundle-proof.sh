#!/bin/sh
set -eu
LOCAL_LOOPBACK_HOST=127.0.0.1

ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
PLATFORM_ROOT=$(CDPATH= cd -- "$ROOT_DIR/../.." && pwd)
ROOT_PARENT=$(CDPATH= cd -- "$PLATFORM_ROOT/.." && pwd)
COMPOSE_DIR="$ROOT_DIR/deploy/compose"
COMPOSE_FILE="deploy/compose/docker-compose.coordinator.yml"
AI_TEAM_OVERRIDE="deploy/compose/docker-compose.ai-team-proof.override.yml"
BOOTSTRAP_SCRIPT="$COMPOSE_DIR/bootstrap-coordinator.sh"
COMPOSE_IMAGE="docker/compose-bin@sha256:6d7c88928df9682427c7d5d0107be041e499c0f5a46760b2330274d1173faa48"
ENV_FILE="$COMPOSE_DIR/.env"
COORDINATOR_ENV_FILE="$COMPOSE_DIR/coordinator.env"

ENV_BACKUP=""
COORDINATOR_ENV_BACKUP=""
GENERATED_EXECUTOR_CONFIG=""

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

wait_for_http() {
  url="$1"
  label="$2"
  if ! bun -e 'const { waitForEndpointOk } = await import("@datacore/operator-diagnostics/operator-http"); await waitForEndpointOk(process.argv[1], { attempts: 30, intervalMs: 2000, timeoutMs: 5000 });' -- "$url"; then
    echo "Timed out waiting for $label at $url" >&2
    exit 1
  fi
}

runtime_get_json() {
  url="$1"
  auth_header="$2"
  bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" runtime-get-json \
    --url "$url" \
    --auth-header "$auth_header"
}

create_worker_bundle_task() {
  runtime_url="$1"
  auth_header="$2"
  project="$3"
  task_id="$4"
  bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" create-session-proof-task \
    --runtime-url "$runtime_url" \
    --auth-header "$auth_header" \
    --assigned-to "$DATACORE_WORKER_BUNDLE_AGENT_ID" \
    --project "$project" \
    --task-id "$task_id" \
    --task-type "dispatch-proof" \
    --summary "Worker bundle proof task"
}

wait_for_ai_team_audit() {
  url="$1"
  auth_header="$2"
  task_id="$3"
  bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" wait-required-task-events \
    --url "$url" \
    --auth-header "$auth_header" \
    --task-id "$task_id" \
    --event-types "coordination_claimed,coordination_dispatched" \
    --attempts 30 \
    --interval-ms 2000
}

free_port() {
  bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" free-port
}

replace_env_value() {
  path="$1"
  key="$2"
  value="$3"
  bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" replace-env-value \
    --path "$path" \
    --key "$key" \
    --value "$value"
}

prepare_runtime_image() {
  runtime_source_dir="${DATACORE_RUNTIME_SOURCE_DIR:?DATACORE_RUNTIME_SOURCE_DIR is required for the worker-bundle proof.}"
  runtime_image="${DATACORE_RUNTIME_PROOF_IMAGE:?DATACORE_RUNTIME_PROOF_IMAGE is required for the worker-bundle proof.}"

  if [ ! -d "$runtime_source_dir" ]; then
    echo "Runtime source directory not found: $runtime_source_dir" >&2
    exit 1
  fi

  runtime_source_dir=$(CDPATH= cd -- "$runtime_source_dir" && pwd)

  if [ "$runtime_source_dir" = "$PLATFORM_ROOT/services/runtime" ]; then
    docker build --no-cache -f "$PLATFORM_ROOT/services/runtime/Dockerfile" -t "$runtime_image" "$PLATFORM_ROOT" >/dev/null
  else
    docker build --no-cache -t "$runtime_image" "$runtime_source_dir" >/dev/null
  fi
  replace_env_value "$ENV_FILE" "DATACORE_RUNTIME_IMAGE" "$runtime_image"
}

register_proof_workers() {
  tmp_dir=".tmp/worker-bundle-proof.$$"
  trap 'rm -rf "$tmp_dir"' EXIT HUP INT TERM

  bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" write-worker-bundle-registry \
    --dir "$tmp_dir" \
    --agent-id "$DATACORE_WORKER_BUNDLE_AGENT_ID"

  compose_cmd -f "$COMPOSE_FILE" cp "$tmp_dir/worker-registry.json" runtime:/var/lib/datacore/worker-registry.json >/dev/null
  compose_cmd -f "$COMPOSE_FILE" cp "$tmp_dir/worker-presence.json" runtime:/var/lib/datacore/worker-presence.json >/dev/null
  rm -rf "$tmp_dir"
  trap cleanup EXIT
}

write_proof_executor_config() {
  GENERATED_EXECUTOR_CONFIG="deploy/ai-team/executors.ai-team.proof.generated.json"
  DATACORE_WORKER_BUNDLE_AGENT_ID="$DATACORE_WORKER_BUNDLE_AGENT_ID" \
  DATACORE_WORKER_BUNDLE_EXECUTOR_ID="$DATACORE_WORKER_BUNDLE_EXECUTOR_ID" \
  bun -e '
const { writeFileSync } = await import("node:fs");
const agentId = process.env.DATACORE_WORKER_BUNDLE_AGENT_ID;
const executorId = process.env.DATACORE_WORKER_BUNDLE_EXECUTOR_ID;
if (!agentId || !executorId) process.exit(1);
writeFileSync("deploy/ai-team/executors.ai-team.proof.generated.json", `${JSON.stringify([{
  executor_id: executorId,
  mode: "cli",
  target_agent: agentId,
  command: ["/bin/sh", "/opt/datacore-platform/deploy/workers/ai-team/dispatch-to-ai-agent.sh"],
  env_allowlist: ["DATACORE_LEGACY_OFFICE_ROOT", "DATACORE_LEGACY_DISPATCH_DRY_RUN"],
  timeout_seconds: 30,
  retry_budget: 1,
  max_parallelism: 1,
  working_directory: ".",
}], null, 2)}\n`);
'
  export DATACORE_AI_TEAM_EXECUTOR_CONFIG_PATH="$GENERATED_EXECUTOR_CONFIG"
}

override_compose_ports() {
  runtime_port="$1"
  coordinator_port="$2"
  replace_env_value "$ENV_FILE" "DATACORE_HTTP_PORT" "$runtime_port"
  replace_env_value "$ENV_FILE" "COORDINATOR_HTTP_PORT" "$coordinator_port"
}

cleanup() {
  if [ "${DATACORE_PROOF_KEEP_STACK:-0}" = "1" ]; then
    return
  fi
  compose_cmd -f "$COMPOSE_FILE" -f "$AI_TEAM_OVERRIDE" --profile coordinator down -v --remove-orphans >/dev/null 2>&1 || true
  if [ -n "$ENV_BACKUP" ] && [ -f "$ENV_BACKUP" ]; then
    mv "$ENV_BACKUP" "$ENV_FILE"
  else
    rm -f "$ENV_FILE"
  fi
  if [ -n "$COORDINATOR_ENV_BACKUP" ] && [ -f "$COORDINATOR_ENV_BACKUP" ]; then
    mv "$COORDINATOR_ENV_BACKUP" "$COORDINATOR_ENV_FILE"
  else
    rm -f "$COORDINATOR_ENV_FILE"
  fi
  if [ -n "$GENERATED_EXECUTOR_CONFIG" ]; then
    rm -f "$GENERATED_EXECUTOR_CONFIG"
  fi
}

trap cleanup EXIT

cd "$ROOT_DIR"

if [ -z "${DATACORE_LEGACY_OFFICE_ROOT:-}" ]; then
  DATACORE_LEGACY_OFFICE_ROOT="$ROOT_PARENT/datacore"
  export DATACORE_LEGACY_OFFICE_ROOT
fi

if [ ! -f "$DATACORE_LEGACY_OFFICE_ROOT/scripts/dispatch-to.sh" ]; then
  echo "Expected legacy dispatch script at $DATACORE_LEGACY_OFFICE_ROOT/scripts/dispatch-to.sh" >&2
  exit 1
fi

if [ ! -f "$ENV_FILE" ]; then
  cp "$COMPOSE_DIR/.env.example" "$ENV_FILE"
fi

if [ ! -f "$COORDINATOR_ENV_FILE" ]; then
  cp "$COMPOSE_DIR/coordinator.env.example" "$COORDINATOR_ENV_FILE"
fi

if [ -f "$ENV_FILE" ]; then
  ENV_BACKUP=$(mktemp)
  cp "$ENV_FILE" "$ENV_BACKUP"
fi

if [ -f "$COORDINATOR_ENV_FILE" ]; then
  COORDINATOR_ENV_BACKUP=$(mktemp)
  cp "$COORDINATOR_ENV_FILE" "$COORDINATOR_ENV_BACKUP"
fi

override_compose_ports "$(free_port)" "$(free_port)"
: "${DATACORE_WORKER_BUNDLE_AGENT_ID:?DATACORE_WORKER_BUNDLE_AGENT_ID is required for the worker-bundle proof.}"
: "${DATACORE_WORKER_BUNDLE_EXECUTOR_ID:?DATACORE_WORKER_BUNDLE_EXECUTOR_ID is required for the worker-bundle proof.}"
: "${DATACORE_COORDINATOR_AGENT_ID:?DATACORE_COORDINATOR_AGENT_ID is required for the worker-bundle proof.}"
write_proof_executor_config

compose_cmd -f "$COMPOSE_FILE" --profile coordinator down -v --remove-orphans >/dev/null 2>&1 || true

prepare_runtime_image
bash "$BOOTSTRAP_SCRIPT"

set -a
. "$COMPOSE_DIR/.env"
set +a
RUNTIME_HTTP_PORT="$DATACORE_HTTP_PORT"
COORDINATOR_EXTERNAL_PORT="$COORDINATOR_HTTP_PORT"
RUNTIME_ADMIN_TOKEN="$DATACORE_HTTP_API_KEY"

set -a
. "$COMPOSE_DIR/coordinator.env"
set +a

compose_cmd -f "$COMPOSE_FILE" --profile coordinator stop coordinator >/dev/null 2>&1 || true
compose_cmd -f "$COMPOSE_FILE" --profile coordinator rm -f coordinator >/dev/null 2>&1 || true
compose_cmd -f "$COMPOSE_FILE" -f "$AI_TEAM_OVERRIDE" --profile coordinator up -d --build coordinator

wait_for_http "http://${LOCAL_LOOPBACK_HOST}:${COORDINATOR_EXTERNAL_PORT}/ready" "Coordinator readiness"
register_proof_workers

TASK_ID="worker-bundle-proof-$(date +%s)"
: "${DATACORE_PROOF_PROJECT:?DATACORE_PROOF_PROJECT is required; the door keeper/operator must select the proof project explicitly.}"
PROJECT="${DATACORE_PROOF_PROJECT}"
AUTH_HEADER="Authorization: Bearer ${RUNTIME_ADMIN_TOKEN}"
RUNTIME_URL="http://${LOCAL_LOOPBACK_HOST}:${RUNTIME_HTTP_PORT}"

create_worker_bundle_task "$RUNTIME_URL" "$AUTH_HEADER" "$PROJECT" "$TASK_ID"

TASKS_JSON=$(runtime_get_json \
  "${RUNTIME_URL}/api/v1/tasks?project=${PROJECT}&task_id=${TASK_ID}&status=all&limit=10" \
  "$AUTH_HEADER")

printf '%s' "$TASKS_JSON" | bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" assert-worker-bundle-task \
  --task-id "$TASK_ID" \
  --project "$PROJECT" \
  --assigned-to "$DATACORE_WORKER_BUNDLE_AGENT_ID"

EVENTS_JSON=$(wait_for_ai_team_audit \
  "${RUNTIME_URL}/api/v1/events?project=${PROJECT}&limit=50" \
  "$AUTH_HEADER" \
  "${TASK_ID}")

printf '%s' "$EVENTS_JSON" | bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" assert-worker-bundle-dispatch \
  --task-id "$TASK_ID" \
  --coordinator-agent-id "$DATACORE_COORDINATOR_AGENT_ID" \
  --executor-id "$DATACORE_WORKER_BUNDLE_EXECUTOR_ID" \
  --target-agent "$DATACORE_WORKER_BUNDLE_AGENT_ID"

printf 'Worker bundle proof passed for project %s task %s\n' "$PROJECT" "$TASK_ID"
