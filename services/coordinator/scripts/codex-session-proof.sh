#!/bin/sh
set -eu
LOCAL_LOOPBACK_HOST=127.0.0.1

ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
PLATFORM_ROOT=$(CDPATH= cd -- "$ROOT_DIR/../.." && pwd)
COMPOSE_DIR="$ROOT_DIR/deploy/compose"
COMPOSE_FILE="deploy/compose/docker-compose.coordinator.yml"
PROOF_OVERRIDE="deploy/compose/docker-compose.codex-session-proof.override.yml"
BOOTSTRAP_SCRIPT="$COMPOSE_DIR/bootstrap-coordinator.sh"
COMPOSE_IMAGE="docker/compose-bin@sha256:6d7c88928df9682427c7d5d0107be041e499c0f5a46760b2330274d1173faa48"
ENV_FILE="$COMPOSE_DIR/.env"
COORDINATOR_ENV_FILE="$COMPOSE_DIR/coordinator.env"

ENV_BACKUP=""
COORDINATOR_ENV_BACKUP=""
FAKE_CODEX_DIR=""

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

override_compose_ports() {
  replace_env_value "$ENV_FILE" "DATACORE_HTTP_PORT" "$1"
  replace_env_value "$ENV_FILE" "COORDINATOR_HTTP_PORT" "$2"
}

wait_for_http() {
  url="$1"
  label="$2"
  if ! bun -e 'const { waitForEndpointOk } = await import("@datacore/operator-diagnostics/operator-http"); await waitForEndpointOk(process.argv[1], { attempts: 60, intervalMs: 2000, timeoutMs: 5000 });' -- "$url"; then
    echo "Timed out waiting for $label at $url" >&2
    exit 1
  fi
}

wait_for_task_completion() {
  url="$1"
  auth_header="$2"
  task_id="$3"
  bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" wait-task-completed \
    --url "$url" \
    --auth-header "$auth_header" \
    --task-id "$task_id"
}

wait_for_event_by_task_id() {
  url="$1"
  auth_header="$2"
  event_type="$3"
  task_id="$4"
  if [ "$event_type" != "worker_session" ]; then
    echo "Unsupported proof event wait type: $event_type" >&2
    exit 1
  fi
  bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" wait-worker-session-event \
    --url "$url" \
    --auth-header "$auth_header" \
    --task-id "$task_id"
}

wait_for_worker_session_task() {
  wait_for_event_by_task_id "$1" "$2" "worker_session" "$3"
}

runtime_get_json() {
  url="$1"
  auth_header="$2"
  bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" runtime-get-json \
    --url "$url" \
    --auth-header "$auth_header"
}

create_session_proof_task() {
  runtime_url="$1"
  auth_header="$2"
  project="$3"
  task_id="$4"
  task_type="$5"
  summary="$6"
  bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" create-session-proof-task \
    --runtime-url "$runtime_url" \
    --auth-header "$auth_header" \
    --assigned-to "$DATACORE_CODEX_PROOF_AGENT_ID" \
    --project "$project" \
    --task-id "$task_id" \
    --task-type "$task_type" \
    --summary "$summary"
}

prepare_runtime_image() {
  runtime_source_dir="${DATACORE_RUNTIME_SOURCE_DIR:?DATACORE_RUNTIME_SOURCE_DIR is required for the Codex session proof.}"
  runtime_image="${DATACORE_RUNTIME_PROOF_IMAGE:?DATACORE_RUNTIME_PROOF_IMAGE is required for the Codex session proof.}"
  build_context=""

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

write_fake_codex() {
  FAKE_CODEX_DIR="$ROOT_DIR/.tmp/codex-session-proof.$$"
  mkdir -p "$FAKE_CODEX_DIR"
  export DATACORE_CODEX_PROOF_DIR="$FAKE_CODEX_DIR"
  replace_env_value "$ENV_FILE" "DATACORE_CODEX_PROOF_DIR" "$FAKE_CODEX_DIR"
  cat >"$FAKE_CODEX_DIR/codex" <<'EOF'
#!/bin/sh
set -eu

if [ "${1:-}" != "exec" ]; then
  echo "expected exec" >&2
  exit 2
fi
shift

mode="new_session"
requested_session_id=""
if [ "${1:-}" = "resume" ]; then
  mode="resumed"
  requested_session_id="${2:-}"
  shift 2
fi

output_last=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    -o|--output-last-message)
      output_last="${2:-}"
      shift 2
      ;;
    --json)
      shift
      ;;
    *)
      shift
      ;;
  esac
done

state_dir="${FAKE_CODEX_STATE_DIR:-/tmp/fake-codex-state}"
mkdir -p "$state_dir"
counter_file="$state_dir/counter"
record_file="$state_dir/invocations.log"

if [ "$mode" = "resumed" ]; then
  thread_id="$requested_session_id"
else
  if [ ! -f "$counter_file" ]; then
    printf '0\n' >"$counter_file"
  fi
  counter=$(cat "$counter_file")
  counter=$((counter + 1))
  printf '%s\n' "$counter" >"$counter_file"
  thread_id="codex-thread-$counter"
fi

printf '%s|%s|%s\n' "$mode" "${DATACORE_TASK_ID:-}" "$thread_id" >>"$record_file"

if [ -n "${WORKER_RUNTIME_URL:-}" ] && [ -n "${WORKER_RUNTIME_TOKEN:-}" ] && [ -n "${DATACORE_TASK_ID:-}" ]; then
  WORKER_THREAD_ID="$thread_id" bun -e '
const taskId = process.env.DATACORE_TASK_ID;
const source = process.env.DATACORE_TARGET_AGENT;
if (!source) {
  console.error("DATACORE_TARGET_AGENT is required.");
  process.exit(1);
}
const response = await fetch(`${process.env.WORKER_RUNTIME_URL}/api/v1/tasks/${taskId}`, {
  method: "PATCH",
  headers: {
    Authorization: `Bearer ${process.env.WORKER_RUNTIME_TOKEN}`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    content: `Fake Codex completed task ${taskId} on ${process.env.WORKER_THREAD_ID}.`,
    project: process.env.DATACORE_TASK_PROJECT ?? "ai-team",
    source,
    status: "completed",
  }),
});
if (!response.ok) {
  console.error(await response.text());
  process.exit(1);
}
'
fi

if [ -n "$output_last" ]; then
  printf 'fake-codex:%s\n' "$thread_id" >"$output_last"
fi

printf '{"type":"thread.started","thread_id":"%s"}\n' "$thread_id"
printf '{"type":"turn.completed"}\n'
EOF
  chmod +x "$FAKE_CODEX_DIR/codex"
}

register_codex_worker() {
  compose_cmd -f "$COMPOSE_FILE" exec -T runtime /bin/sh -lc \
    "printf '%s\n' '{\"workers\":[{\"agent_id\":\"'\"$DATACORE_CODEX_PROOF_AGENT_ID\"'\",\"cli\":\"'\"$DATACORE_CODEX_PROOF_TOOL\"'\",\"model_alias\":\"'\"$DATACORE_CODEX_PROOF_MODEL_ALIAS\"'\",\"phases\":[]}]}' > /var/lib/datacore/worker-registry.json && printf '%s\n' '{\"contract\":\"launcher_session_best_effort_v1\",\"workers\":[]}' > /var/lib/datacore/worker-presence.json"
}

append_stale_session() {
  runtime_port="$1"
  token="$2"
  project="$3"
  thread_id="$4"
  opened_at="$5"
  task_id="$6"
  bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" append-stale-worker-session \
    --runtime-url "http://${LOCAL_LOOPBACK_HOST}:${runtime_port}" \
    --auth-header "Authorization: Bearer ${token}" \
    --project "$project" \
    --thread-id "$thread_id" \
    --opened-at "$opened_at" \
    --task-id "$task_id" \
    --tool "codex"
}

cleanup() {
  if [ "${DATACORE_PROOF_KEEP_STACK:-0}" != "1" ]; then
    compose_cmd -f "$COMPOSE_FILE" -f "$PROOF_OVERRIDE" --profile coordinator down -v --remove-orphans >/dev/null 2>&1 || true
  fi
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
  if [ -n "$FAKE_CODEX_DIR" ] && [ -d "$FAKE_CODEX_DIR" ] && [ "${DATACORE_PROOF_KEEP_STACK:-0}" != "1" ]; then
    rm -rf "$FAKE_CODEX_DIR"
  fi
}

write_artifact() {
  artifact_path="${DATACORE_CODEX_SESSION_PROOF_ARTIFACT:-}"
  if [ -z "$artifact_path" ]; then
    return 0
  fi

  bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" write-continuity-artifact \
    --artifact-path "$artifact_path" \
    --runtime-http-port "$RUNTIME_HTTP_PORT" \
    --coordinator-http-port "$COORDINATOR_EXTERNAL_PORT" \
    --runtime-admin-token "$RUNTIME_ADMIN_TOKEN" \
    --worker-token "$CODEX_TOKEN" \
    --project "$PROJECT" \
    --task1 "$TASK1" \
    --task2 "$TASK2" \
    --task3 "$TASK3" \
    --first-thread-id "$FIRST_THREAD_ID" \
    --first-opened-at "$FIRST_OPENED_AT" \
    --first-session-event-id "$FIRST_SESSION_EVENT_ID" \
    --latest-thread-id "$LATEST_THREAD_ID" \
    --latest-opened-at "$LATEST_OPENED_AT"
}

trap cleanup EXIT

cd "$ROOT_DIR"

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
: "${DATACORE_CODEX_PROOF_AGENT_ID:?DATACORE_CODEX_PROOF_AGENT_ID is required for the Codex session proof.}"
: "${DATACORE_CODEX_PROOF_TOOL:?DATACORE_CODEX_PROOF_TOOL is required for the Codex session proof.}"
: "${DATACORE_CODEX_PROOF_MODEL_ALIAS:?DATACORE_CODEX_PROOF_MODEL_ALIAS is required for the Codex session proof.}"
compose_cmd -f "$COMPOSE_FILE" --profile coordinator down -v --remove-orphans >/dev/null 2>&1 || true
prepare_runtime_image
bash "$BOOTSTRAP_SCRIPT"
write_fake_codex

set -a
. "$COMPOSE_DIR/.env"
set +a
RUNTIME_HTTP_PORT="$DATACORE_HTTP_PORT"
COORDINATOR_EXTERNAL_PORT="$COORDINATOR_HTTP_PORT"
RUNTIME_ADMIN_TOKEN="$DATACORE_HTTP_API_KEY"

CODEX_TOKEN=$(
  compose_cmd -f "$COMPOSE_FILE" exec -T runtime /app/datacore agent-create \
    --agent-id "$DATACORE_CODEX_PROOF_AGENT_ID" \
    --scopes tasks:write,events:write |
    bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" json-field --field token
)

replace_env_value "$COORDINATOR_ENV_FILE" "WORKER_RUNTIME_TOKEN" "$CODEX_TOKEN"

compose_cmd -f "$COMPOSE_FILE" --profile coordinator stop coordinator >/dev/null 2>&1 || true
compose_cmd -f "$COMPOSE_FILE" --profile coordinator rm -f coordinator >/dev/null 2>&1 || true
compose_cmd -f "$COMPOSE_FILE" -f "$PROOF_OVERRIDE" --profile coordinator up -d --build coordinator

wait_for_http "http://${LOCAL_LOOPBACK_HOST}:${COORDINATOR_EXTERNAL_PORT}/ready" "Coordinator readiness"
register_codex_worker

AUTH_HEADER="Authorization: Bearer ${RUNTIME_ADMIN_TOKEN}"
RUNTIME_URL="http://${LOCAL_LOOPBACK_HOST}:${RUNTIME_HTTP_PORT}"
TASK1="codex-session-proof-1-$(date +%s)"
TASK2="codex-session-proof-2-$(date +%s)"
TASK3="codex-session-proof-3-$(date +%s)"
: "${DATACORE_PROOF_PROJECT:?DATACORE_PROOF_PROJECT is required; the door keeper/operator must select the proof project explicitly.}"
PROJECT="${DATACORE_PROOF_PROJECT}"

for task_id in "$TASK1" "$TASK2"; do
  create_session_proof_task \
    "$RUNTIME_URL" \
    "$AUTH_HEADER" \
    "$PROJECT" \
    "$task_id" \
    "session-proof" \
    "Codex continuity proof task ${task_id}"

  wait_for_task_completion \
    "${RUNTIME_URL}/api/v1/tasks?project=${PROJECT}&task_id=${task_id}&status=all&limit=10" \
    "$AUTH_HEADER" \
    "$task_id" >/dev/null
  wait_for_worker_session_task \
    "${RUNTIME_URL}/api/v1/events?project=${PROJECT}&type=worker_session&limit=80" \
    "$AUTH_HEADER" \
    "$task_id" >/dev/null
done

WORKER_EVENTS_JSON=$(runtime_get_json \
  "${RUNTIME_URL}/api/v1/events?project=${PROJECT}&type=worker_session&limit=100" \
  "$AUTH_HEADER")

eval "$(
  bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" continuity-start-env \
    --events-json "$WORKER_EVENTS_JSON" \
    --task1 "$TASK1" \
    --task2 "$TASK2"
)"

SECOND_EVENTS_JSON=$(runtime_get_json \
  "${RUNTIME_URL}/api/v1/events?project=${PROJECT}&type=coordination_dispatched&limit=100" \
  "$AUTH_HEADER")

bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" assert-continuity-dispatch \
  --events-json "$SECOND_EVENTS_JSON" \
  --task1 "$TASK1" \
  --task2 "$TASK2" \
  --thread-id "$FIRST_THREAD_ID" \
  --event-id "$FIRST_SESSION_EVENT_ID"

SECOND_SESSION_JSON=$(runtime_get_json \
  "${RUNTIME_URL}/api/v1/worker-sessions?project=${PROJECT}&owner_agent=${DATACORE_CODEX_PROOF_AGENT_ID}&tool=${DATACORE_CODEX_PROOF_TOOL}&limit=10" \
  "$AUTH_HEADER")

bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" assert-resumed-latest-session \
  --sessions-json "$SECOND_SESSION_JSON" \
  --thread-id "$FIRST_THREAD_ID"

append_stale_session "$RUNTIME_HTTP_PORT" "$CODEX_TOKEN" "$PROJECT" "$FIRST_THREAD_ID" "$FIRST_OPENED_AT" "$TASK2"

create_session_proof_task \
  "$RUNTIME_URL" \
  "$AUTH_HEADER" \
  "$PROJECT" \
  "$TASK3" \
  "session-proof" \
  "Codex stale fallback proof task ${TASK3}"

wait_for_task_completion \
  "${RUNTIME_URL}/api/v1/tasks?project=${PROJECT}&task_id=${TASK3}&status=all&limit=10" \
  "$AUTH_HEADER" \
  "$TASK3" >/dev/null
wait_for_worker_session_task \
  "${RUNTIME_URL}/api/v1/events?project=${PROJECT}&type=worker_session&limit=100" \
  "$AUTH_HEADER" \
  "$TASK3" >/dev/null

FINAL_EVENTS_JSON=$(runtime_get_json \
  "${RUNTIME_URL}/api/v1/events?project=${PROJECT}&type=coordination_dispatched&limit=100" \
  "$AUTH_HEADER")
FINAL_SESSION_JSON=$(runtime_get_json \
  "${RUNTIME_URL}/api/v1/worker-sessions?project=${PROJECT}&owner_agent=${DATACORE_CODEX_PROOF_AGENT_ID}&tool=${DATACORE_CODEX_PROOF_TOOL}&limit=10" \
  "$AUTH_HEADER")

eval "$(
  bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" final-fallback-env \
    --events-json "$FINAL_EVENTS_JSON" \
    --sessions-json "$FINAL_SESSION_JSON" \
    --task-id "$TASK3" \
    --first-thread-id "$FIRST_THREAD_ID"
)"

write_artifact
printf 'Codex session proof passed: %s -> %s resumed, stale fallback -> %s\n' "$TASK1" "$TASK2" "$TASK3"
