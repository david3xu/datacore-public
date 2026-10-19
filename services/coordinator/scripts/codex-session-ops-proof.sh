#!/bin/sh
set -eu
LOCAL_LOOPBACK_HOST=127.0.0.1

ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
ARTIFACT_DIR="$ROOT_DIR/.tmp/codex-session-ops-proof"
PROOF_ARTIFACT="$ARTIFACT_DIR/continuity-proof.json"
LATEST_SESSION_RAW="$ARTIFACT_DIR/latest-session.json"
MARKED_STALE_RAW="$ARTIFACT_DIR/marked-stale.json"
RECOVERED_SESSION_RAW="$ARTIFACT_DIR/recovered-session.json"

mkdir -p "$ARTIFACT_DIR"
: "${DATACORE_CODEX_PROOF_AGENT_ID:?DATACORE_CODEX_PROOF_AGENT_ID is required for the Codex session ops proof.}"
: "${DATACORE_CODEX_PROOF_TOOL:?DATACORE_CODEX_PROOF_TOOL is required for the Codex session ops proof.}"

wait_for_task_completion() {
  url="$1"
  auth_header="$2"
  task_id="$3"
  bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" wait-task-completed \
    --url "$url" \
    --auth-header "$auth_header" \
    --task-id "$task_id" >/dev/null
}

wait_for_worker_session() {
  url="$1"
  auth_header="$2"
  task_id="$3"
  bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" wait-worker-session-event \
    --url "$url" \
    --auth-header "$auth_header" \
    --task-id "$task_id" >/dev/null
}

runtime_get_json() {
  url="$1"
  auth_header="$2"
  bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" runtime-get-json \
    --url "$url" \
    --auth-header "$auth_header"
}

create_session_ops_proof_task() {
  runtime_url="$1"
  auth_header="$2"
  project="$3"
  task_id="$4"
  bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" create-session-proof-task \
    --runtime-url "$runtime_url" \
    --auth-header "$auth_header" \
    --assigned-to "$DATACORE_CODEX_PROOF_AGENT_ID" \
    --project "$project" \
    --task-id "$task_id" \
    --task-type "session-ops-proof" \
    --summary "Codex operator recovery proof task ${task_id}"
}

cleanup() {
  if [ "${DATACORE_PROOF_KEEP_STACK:-0}" != "1" ] && [ -f "$PROOF_ARTIFACT" ]; then
    runtime_port=$(bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" artifact-field --path "$PROOF_ARTIFACT" --field runtime_http_port)
    if [ -n "$runtime_port" ]; then
      docker rm -f datacore-platform-coordinator datacore-platform-runtime datacore-platform-postgres >/dev/null 2>&1 || true
      docker network rm compose_default >/dev/null 2>&1 || true
    fi
  fi
}

trap cleanup EXIT

DATACORE_PROOF_KEEP_STACK=1 \
DATACORE_CODEX_SESSION_PROOF_ARTIFACT="$PROOF_ARTIFACT" \
bash "$ROOT_DIR/scripts/codex-session-proof.sh" >/dev/null

export PROOF_ARTIFACT
eval "$(
  bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" artifact-env --path "$PROOF_ARTIFACT"
)"

AUTH_HEADER="Authorization: Bearer ${RUNTIME_ADMIN_TOKEN}"
RUNTIME_URL="http://${LOCAL_LOOPBACK_HOST}:${RUNTIME_HTTP_PORT}"

bun "$ROOT_DIR/src/admin/worker-sessions/inspect.ts" \
  --runtime-url "$RUNTIME_URL" \
  --runtime-token "$RUNTIME_ADMIN_TOKEN" \
  --project "$PROJECT" \
  --owner-agent "$DATACORE_CODEX_PROOF_AGENT_ID" \
  --tool "$DATACORE_CODEX_PROOF_TOOL" \
  --raw >"$LATEST_SESSION_RAW"

bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" assert-latest-session-state \
  --path "$LATEST_SESSION_RAW" \
  --thread-id "$LATEST_THREAD_ID" \
  --state active \
  --label "before operator recovery"

bun "$ROOT_DIR/src/admin/worker-sessions/set-state.ts" \
  --runtime-url "$RUNTIME_URL" \
  --runtime-token "$RUNTIME_ADMIN_TOKEN" \
  --project "$PROJECT" \
  --owner-agent "$DATACORE_CODEX_PROOF_AGENT_ID" \
  --tool "$DATACORE_CODEX_PROOF_TOOL" \
  --external-session-id "$LATEST_THREAD_ID" \
  --opened-at "$LATEST_OPENED_AT" \
  --task-id "$TASK3" \
  --state stale >/dev/null

bun "$ROOT_DIR/src/admin/worker-sessions/inspect.ts" \
  --runtime-url "$RUNTIME_URL" \
  --runtime-token "$RUNTIME_ADMIN_TOKEN" \
  --project "$PROJECT" \
  --owner-agent codex \
  --tool codex \
  --raw >"$MARKED_STALE_RAW"

bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" assert-latest-session-state \
  --path "$MARKED_STALE_RAW" \
  --thread-id "$LATEST_THREAD_ID" \
  --state stale \
  --label "after marking stale"

TASK4="codex-session-ops-proof-4-$(date +%s)"
create_session_ops_proof_task "$RUNTIME_URL" "$AUTH_HEADER" "$PROJECT" "$TASK4"

wait_for_task_completion \
  "${RUNTIME_URL}/api/v1/tasks?project=${PROJECT}&task_id=${TASK4}&status=all&limit=10" \
  "$AUTH_HEADER" \
  "$TASK4"

wait_for_worker_session \
  "${RUNTIME_URL}/api/v1/events?project=${PROJECT}&type=worker_session&limit=100" \
  "$AUTH_HEADER" \
  "$TASK4"

bun "$ROOT_DIR/src/admin/worker-sessions/inspect.ts" \
  --runtime-url "$RUNTIME_URL" \
  --runtime-token "$RUNTIME_ADMIN_TOKEN" \
  --project "$PROJECT" \
  --owner-agent codex \
  --tool codex \
  --raw >"$RECOVERED_SESSION_RAW"

RECOVERY_EVENTS_JSON=$(runtime_get_json \
  "${RUNTIME_URL}/api/v1/events?project=${PROJECT}&type=coordination_dispatched&limit=100" \
  "$AUTH_HEADER")

bun "$ROOT_DIR/proofs/worker-session-proof-helpers.ts" assert-ops-recovery \
  --events-json "$RECOVERY_EVENTS_JSON" \
  --sessions-path "$RECOVERED_SESSION_RAW" \
  --task-id "$TASK4" \
  --stale-thread-id "$LATEST_THREAD_ID"

printf 'Codex session ops proof passed. Artifacts:\n'
printf '  %s\n' "$PROOF_ARTIFACT" "$LATEST_SESSION_RAW" "$MARKED_STALE_RAW" "$RECOVERED_SESSION_RAW"
