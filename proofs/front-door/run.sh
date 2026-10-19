#!/bin/bash
set -euo pipefail
LOCAL_LOOPBACK_HOST=127.0.0.1

# Explicit target selection, no default -- absent or invalid is a hard
# failure naming what's wrong, so a passing run is never ambiguous about
# which topology it validated. Same shape as proofs/full-platform's fork.
#
# local:  byte-identical to the pre-C3 behavior. Bootstraps a fresh
#         docker-compose stack, mints the front-door token via
#         `docker compose exec ... agent-create`.
# hosted: never runs docker compose. Reads DATACORE_RUNTIME_URL,
#         DATACORE_GATEWAY_URL, DATACORE_HTTP_API_KEY from the
#         environment and mints the front-door token via a real HTTPS
#         call to POST /api/v1/agents (C3), gated by the admin scope
#         DATACORE_HTTP_API_KEY already carries.
TARGET=""
while [ $# -gt 0 ]; do
  case "$1" in
    --target)
      # First occurrence wins (matching full-platform's indexOf-based
      # resolveTarget) so a caller's explicit --target always beats a
      # wrapper script's default appended after "$@".
      if [ -z "$TARGET" ]; then
        TARGET="${2:-}"
      fi
      shift 2
      ;;
    *)
      shift
      ;;
  esac
done
if [ -z "$TARGET" ]; then
  TARGET="${DATACORE_PROOF_TARGET:-}"
fi
if [ "$TARGET" != "local" ] && [ "$TARGET" != "hosted" ]; then
  echo "--target or DATACORE_PROOF_TARGET is required and must be \"local\" or \"hosted\" (got: ${TARGET:-unset})." >&2
  echo "There is no default -- pass one explicitly so a passing run is unambiguous about which topology it validated." >&2
  exit 1
fi

ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/../.." && pwd)
ROOT_PARENT=$(CDPATH= cd -- "$ROOT_DIR/.." && pwd)
ROOT_NAME=$(basename "$ROOT_DIR")
COMPOSE_FILE="docker-compose.yml"
ENV_FILE="$ROOT_DIR/.env"
ENV_TEMPLATE="$ROOT_DIR/.env.example"
COMPOSE_IMAGE="docker/compose-bin@sha256:6d7c88928df9682427c7d5d0107be041e499c0f5a46760b2330274d1173faa48"
COMPOSE_PROJECT_NAME="${DATACORE_PLATFORM_COMPOSE_PROJECT:-datacore-platform-front-door-proof-$$}"
export BOOTSTRAP_PLATFORM_PACKAGE="@datacore/operator-diagnostics/bootstrap-platform"
ARTIFACT_DIR="$ROOT_DIR/.tmp/front-door-proof"
EVENT_FETCH_LIMIT=100
FRONT_DOOR_MCP_CONFIG="$ARTIFACT_DIR/front-door-mcp-config.json"
MCP_INITIALIZE_JSON="$ARTIFACT_DIR/mcp-initialize.json"
MCP_TOOLS_LIST_JSON="$ARTIFACT_DIR/mcp-tools-list.json"
POSITIVE_START_JSON="$ARTIFACT_DIR/positive-start-task.json"
POSITIVE_ACTION_JSON="$ARTIFACT_DIR/positive-request-task-action.json"
POSITIVE_TEAM_STATE_JSON="$ARTIFACT_DIR/positive-get-task-team-state.json"
POSITIVE_UPDATE_JSON="$ARTIFACT_DIR/positive-update-task.json"
NEGATIVE_START_JSON="$ARTIFACT_DIR/negative-start-task.json"
NEGATIVE_ACTION_JSON="$ARTIFACT_DIR/negative-request-task-action.json"
NEGATIVE_TEAM_STATE_JSON="$ARTIFACT_DIR/negative-get-task-team-state.json"
LIFECYCLE_BLOCKED_START_JSON="$ARTIFACT_DIR/lifecycle-blocked-start-task.json"
LIFECYCLE_BLOCKED_TEAM_STATE_JSON="$ARTIFACT_DIR/lifecycle-blocked-get-task-team-state.json"
LIFECYCLE_BLOCKED_RELEASE_JSON="$ARTIFACT_DIR/lifecycle-blocked-release-task.json"
LIFECYCLE_REWORK_IMPL_START_JSON="$ARTIFACT_DIR/lifecycle-rework-implementation-start-task.json"
LIFECYCLE_REWORK_IMPL_TEAM_STATE_JSON="$ARTIFACT_DIR/lifecycle-rework-implementation-get-task-team-state.json"
LIFECYCLE_REWORK_IMPL_RELEASE_JSON="$ARTIFACT_DIR/lifecycle-rework-implementation-release-task.json"
LIFECYCLE_REWORK_REVIEW_START_JSON="$ARTIFACT_DIR/lifecycle-rework-review-start-task.json"
LIFECYCLE_REWORK_VERDICT_JSON="$ARTIFACT_DIR/lifecycle-rework-record-review-verdict.json"
LIFECYCLE_REWORK_REVIEW_TEAM_STATE_JSON="$ARTIFACT_DIR/lifecycle-rework-review-get-task-team-state.json"
LIFECYCLE_REWORK_REVIEW_RELEASE_JSON="$ARTIFACT_DIR/lifecycle-rework-review-release-task.json"
LIFECYCLE_REWORK_RETURN_JSON="$ARTIFACT_DIR/lifecycle-rework-return-to-implementation.json"
LIFECYCLE_APPROVE_IMPL_START_JSON="$ARTIFACT_DIR/lifecycle-approve-implementation-start-task.json"
LIFECYCLE_APPROVE_IMPL_RELEASE_JSON="$ARTIFACT_DIR/lifecycle-approve-implementation-release-task.json"
LIFECYCLE_APPROVE_REVIEW_START_JSON="$ARTIFACT_DIR/lifecycle-approve-review-start-task.json"
LIFECYCLE_APPROVE_VERDICT_JSON="$ARTIFACT_DIR/lifecycle-approve-record-review-verdict.json"
LIFECYCLE_APPROVE_REVIEW_RELEASE_JSON="$ARTIFACT_DIR/lifecycle-approve-review-release-task.json"
LIFECYCLE_APPROVE_LESSON_JSON="$ARTIFACT_DIR/lifecycle-approve-close-lesson.json"
LIFECYCLE_APPROVE_CLOSE_JSON="$ARTIFACT_DIR/lifecycle-approve-close-task.json"
GATEWAY_ALLOW_RESPONSE_JSON="$ARTIFACT_DIR/gateway-allow-response.json"
SUMMARY_JSON="$ARTIFACT_DIR/summary.json"

compose_cmd() {
  if docker compose version >/dev/null 2>&1; then
    docker compose -p "$COMPOSE_PROJECT_NAME" "$@"
    return
  fi
  if command -v docker-compose >/dev/null 2>&1; then
    docker-compose -p "$COMPOSE_PROJECT_NAME" "$@"
    return
  fi
  docker run --rm \
    --entrypoint /docker-compose \
    -v /var/run/docker.sock:/var/run/docker.sock \
    -v "$ROOT_PARENT":/workspace \
    -w "/workspace/$ROOT_NAME" \
    "$COMPOSE_IMAGE" -p "$COMPOSE_PROJECT_NAME" "$@"
}

require_command() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Required command not found: $1" >&2
    exit 1
  fi
}

cleanup() {
  if [ "$TARGET" = "hosted" ]; then
    # No local stack was ever brought up -- nothing to tear down.
    return
  fi
  if [ "${DATACORE_PROOF_KEEP_STACK:-0}" = "1" ]; then
    return
  fi
  compose_cmd -f "$COMPOSE_FILE" --profile coordinator --profile gateway down -v --remove-orphans >/dev/null 2>&1 || true
}

FRONT_DOOR_PROOF_HELPER="$ROOT_DIR/proofs/front-door/helpers.ts"

proof_helper() {
  bun "$FRONT_DOOR_PROOF_HELPER" "$@"
}

proof_payload() {
  proof_helper payload "$@"
}

prepare_env() {
  proof_helper prepare-proof-env \
    --artifact-dir "$ARTIFACT_DIR" \
    --env "$ENV_FILE" \
    --template "$ENV_TEMPLATE"
}

extract_json_field() {
  local field="$1"
  proof_helper extract-json-field --field "$field"
}

seed_task_via_http() {
  local api_base="$1"
  local auth_header="$2"
  local task_id="$3"
  local summary="$4"
  local source="$5"
  local project="$6"
  local assigned_to="$7"
  local phase="${8:-}"
  local review_for="${9:-}"
  local decision_ref="${10:-}"

  proof_helper seed-task-http \
    --api-base "$api_base" \
    --auth-header "$auth_header" \
    --task-id "$task_id" \
    --summary "$summary" \
    --source "$source" \
    --project "$project" \
    --assigned-to "$assigned_to" \
    --phase "$phase" \
    --review-for "$review_for" \
    --decision-ref "$decision_ref"
}

mcp_initialize() {
  local output_path="$1"
  proof_helper mcp-initialize --runtime-url "$RUNTIME_MCP_URL" --token "$FRONT_DOOR_TOKEN" --output "$output_path"
}

mcp_tool_call() {
  local request_id="$1"
  local tool_name="$2"
  local arguments_json="$3"
  local output_path="$4"
  proof_helper mcp-tool-call --runtime-url "$RUNTIME_MCP_URL" --token "$FRONT_DOOR_TOKEN" --request-id "$request_id" --tool-name "$tool_name" --arguments-json "$arguments_json" --output "$output_path"
}

mcp_tools_list() {
  local output_path="$1"
  proof_helper mcp-tools-list --runtime-url "$RUNTIME_MCP_URL" --token "$FRONT_DOOR_TOKEN" --output "$output_path"
}

assert_mcp_success() {
  proof_helper assert-mcp-success --path "$1" --label "$2"
}

assert_tool_list() {
  proof_helper assert-tool-list --path "$1"
}

assert_positive_mcp_readback() {
  proof_helper assert-positive-mcp-readback --path "$1"
}

assert_negative_mcp_readback() {
  proof_helper assert-negative-mcp-readback --path "$1"
}

assert_mcp_tool_error_contains() {
  proof_helper assert-mcp-tool-error-contains --path "$1" --label "$2" --expected-message "$3"
}

assert_decision_blocked_mcp_readback() {
  proof_helper assert-decision-blocked-mcp-readback --path "$1"
}

assert_rework_verdict_mcp_readback() {
  proof_helper assert-rework-verdict-mcp-readback --path "$1"
}

wait_for_task_status() {
  local url="$1"
  local auth_header="$2"
  local task_id="$3"
  local expected_status="$4"
  proof_helper wait-task-status --url "$url" --auth-header "$auth_header" --task-id "$task_id" --status "$expected_status"
}

wait_for_task_phase_status() {
  local url="$1"
  local auth_header="$2"
  local task_id="$3"
  local expected_status="$4"
  local expected_phase="$5"
  proof_helper wait-task-status --url "$url" --auth-header "$auth_header" --task-id "$task_id" --status "$expected_status" --phase "$expected_phase"
}

wait_for_positive_events() {
  local url="$1"
  local auth_header="$2"
  local task_id="$3"
  proof_helper wait-positive-events --url "$url" --auth-header "$auth_header" --task-id "$task_id"
}

wait_for_negative_events() {
  local url="$1"
  local auth_header="$2"
  local task_id="$3"
  proof_helper wait-negative-events --url "$url" --auth-header "$auth_header" --task-id "$task_id"
}

wait_for_gateway_usage_event() {
  local url="$1"
  local auth_header="$2"
  local request_id="$3"
  local task_id="$4"
  local phase="$5"
  proof_helper wait-gateway-usage-event --url "$url" --auth-header "$auth_header" --request-id "$request_id" --task-id "$task_id" --phase "$phase"
}

fetch_task_team_state() {
  local url="$1"
  local auth_header="$2"
  curl -fsS "$url" -H "$auth_header"
}

assert_positive_team_state() {
  printf '%s' "$1" | proof_helper assert-positive-team-state
}

assert_negative_team_state() {
  printf '%s' "$1" | proof_helper assert-negative-team-state
}

assert_rework_http_team_state() {
  printf '%s' "$1" | proof_helper assert-rework-http-team-state
}

assert_close_ready_http_team_state() {
  printf '%s' "$1" | proof_helper assert-close-ready-http-team-state
}

assert_gateway_success() {
  proof_helper assert-gateway-success --path "$1" --request-id "$2"
}

write_front_door_config() {
  proof_helper write-front-door-config --path "$FRONT_DOOR_MCP_CONFIG" --runtime-url "$1" --token "$2"
}

write_summary() {
  proof_helper write-summary \
    --path "$SUMMARY_JSON" \
    --runtime-url "$1" \
    --project "$2" \
    --positive-task-id "$3" \
    --negative-task-id "$4" \
    --negative-review-for-task-id "$5" \
    --lifecycle-blocked-task-id "$6" \
    --lifecycle-rework-task-id "$7" \
    --lifecycle-rework-review-task-id "$8" \
    --lifecycle-approve-task-id "$9" \
    --lifecycle-approve-review-task-id "${10}" \
    --gateway-request-id "${11}" \
    --front-door-mcp-config-path "$FRONT_DOOR_MCP_CONFIG" \
    --mcp-initialize-path "$MCP_INITIALIZE_JSON" \
    --mcp-tools-list-path "$MCP_TOOLS_LIST_JSON" \
    --positive-start-task-path "$POSITIVE_START_JSON" \
    --positive-request-task-action-path "$POSITIVE_ACTION_JSON" \
    --positive-get-task-team-state-path "$POSITIVE_TEAM_STATE_JSON" \
    --positive-update-task-path "$POSITIVE_UPDATE_JSON" \
    --negative-start-task-path "$NEGATIVE_START_JSON" \
    --negative-request-task-action-path "$NEGATIVE_ACTION_JSON" \
    --negative-get-task-team-state-path "$NEGATIVE_TEAM_STATE_JSON" \
    --lifecycle-blocked-start-task-path "$LIFECYCLE_BLOCKED_START_JSON" \
    --lifecycle-blocked-get-task-team-state-path "$LIFECYCLE_BLOCKED_TEAM_STATE_JSON" \
    --lifecycle-blocked-release-task-path "$LIFECYCLE_BLOCKED_RELEASE_JSON" \
    --lifecycle-rework-implementation-start-task-path "$LIFECYCLE_REWORK_IMPL_START_JSON" \
    --lifecycle-rework-implementation-get-task-team-state-path "$LIFECYCLE_REWORK_IMPL_TEAM_STATE_JSON" \
    --lifecycle-rework-implementation-release-task-path "$LIFECYCLE_REWORK_IMPL_RELEASE_JSON" \
    --lifecycle-rework-review-start-task-path "$LIFECYCLE_REWORK_REVIEW_START_JSON" \
    --lifecycle-rework-record-review-verdict-path "$LIFECYCLE_REWORK_VERDICT_JSON" \
    --lifecycle-rework-review-get-task-team-state-path "$LIFECYCLE_REWORK_REVIEW_TEAM_STATE_JSON" \
    --lifecycle-rework-review-release-task-path "$LIFECYCLE_REWORK_REVIEW_RELEASE_JSON" \
    --lifecycle-rework-return-to-implementation-path "$LIFECYCLE_REWORK_RETURN_JSON" \
    --lifecycle-approve-implementation-start-task-path "$LIFECYCLE_APPROVE_IMPL_START_JSON" \
    --lifecycle-approve-implementation-release-task-path "$LIFECYCLE_APPROVE_IMPL_RELEASE_JSON" \
    --lifecycle-approve-review-start-task-path "$LIFECYCLE_APPROVE_REVIEW_START_JSON" \
    --lifecycle-approve-record-review-verdict-path "$LIFECYCLE_APPROVE_VERDICT_JSON" \
    --lifecycle-approve-review-release-task-path "$LIFECYCLE_APPROVE_REVIEW_RELEASE_JSON" \
    --lifecycle-approve-close-task-path "$LIFECYCLE_APPROVE_CLOSE_JSON" \
    --gateway-allow-response-path "$GATEWAY_ALLOW_RESPONSE_JSON"
}

trap cleanup EXIT

require_command curl
require_command bun

cd "$ROOT_DIR"

if [ "$TARGET" = "local" ]; then
  require_command docker
  export DATACORE_PLATFORM_COMPOSE_PROJECT="$COMPOSE_PROJECT_NAME"
  prepare_env
  bun -e 'const mod = await import(process.env.BOOTSTRAP_PLATFORM_PACKAGE); process.exit(await mod.bootstrapPlatformRunMain(process.argv.slice(1)));' --

  set -a
  . "$ENV_FILE"
  set +a
else
  # hosted: no local stack, no local .env to source. The three values the
  # rest of this script needs (DATACORE_RUNTIME_URL, DATACORE_GATEWAY_URL,
  # DATACORE_HTTP_API_KEY) come straight from the operator's environment,
  # same names full-platform's hosted mode already uses.
  : "${DATACORE_RUNTIME_URL:?DATACORE_RUNTIME_URL is required when --target hosted}"
  : "${DATACORE_GATEWAY_URL:?DATACORE_GATEWAY_URL is required when --target hosted}"
  : "${DATACORE_HTTP_API_KEY:?DATACORE_HTTP_API_KEY is required when --target hosted}"
  mkdir -p "$ARTIFACT_DIR"
fi

# Unique per run (not just per host): a hosted database persists across
# runs, unlike local mode's fresh-bootstrapped-every-time stack. A fixed
# agent id here meant a second hosted run would hit createAgent's 409 and,
# without the explicit handling below, silently fail three steps later
# instead of at the mint itself.
FRONT_DOOR_SOURCE="claude-code-proof-$(date +%s)"
FRONT_DOOR_PROJECT="${DATACORE_PROOF_PROJECT:-}"
if [[ -z "$FRONT_DOOR_PROJECT" ]]; then
  echo "DATACORE_PROOF_PROJECT is required" >&2
  exit 2
fi
IMPLEMENTATION_AGENT="${DATACORE_PROOF_IMPLEMENTATION_AGENT:-}"
if [[ -z "$IMPLEMENTATION_AGENT" ]]; then
  echo "DATACORE_PROOF_IMPLEMENTATION_AGENT is required" >&2
  exit 2
fi
REVIEW_AGENT="${DATACORE_PROOF_REVIEW_AGENT:-}"
if [[ -z "$REVIEW_AGENT" ]]; then
  echo "DATACORE_PROOF_REVIEW_AGENT is required" >&2
  exit 2
fi
POSITIVE_TASK_ID="front-door-proof-positive-$(date +%s)"
NEGATIVE_REVIEW_FOR_TASK_ID="front-door-proof-reviewed-$(date +%s)"
NEGATIVE_TASK_ID="front-door-proof-negative-$(date +%s)"
LIFECYCLE_BLOCKED_TASK_ID="front-door-proof-lifecycle-blocked-$(date +%s)"
LIFECYCLE_REWORK_TASK_ID="front-door-proof-lifecycle-rework-impl-$(date +%s)"
LIFECYCLE_REWORK_REVIEW_TASK_ID="front-door-proof-lifecycle-rework-review-$(date +%s)"
LIFECYCLE_APPROVE_TASK_ID="front-door-proof-lifecycle-approve-impl-$(date +%s)"
LIFECYCLE_APPROVE_REVIEW_TASK_ID="front-door-proof-lifecycle-approve-review-$(date +%s)"
LIFECYCLE_DECISION_REF="ADR-front-door-proof-lifecycle-closure"
GATEWAY_REQUEST_ID="front-door-proof-gateway-$(date +%s)"
if [ "$TARGET" = "local" ]; then
  RUNTIME_MCP_URL="http://${LOCAL_LOOPBACK_HOST}:${DATACORE_HTTP_PORT}/mcp"
  RUNTIME_API_BASE="http://${LOCAL_LOOPBACK_HOST}:${DATACORE_HTTP_PORT}/api/v1"
  GATEWAY_BASE="http://${LOCAL_LOOPBACK_HOST}:${GATEWAY_HTTP_PORT}"
else
  RUNTIME_MCP_URL="${DATACORE_RUNTIME_URL%/}/mcp"
  RUNTIME_API_BASE="${DATACORE_RUNTIME_URL%/}/api/v1"
  GATEWAY_BASE="${DATACORE_GATEWAY_URL%/}"
fi
RUNTIME_ADMIN_HEADER="Authorization: Bearer ${DATACORE_HTTP_API_KEY}"

if [ "$TARGET" = "local" ]; then
  FRONT_DOOR_TOKEN=$(
    compose_cmd -f "$COMPOSE_FILE" exec -T runtime /app/datacore agent-create \
      --agent-id "$FRONT_DOOR_SOURCE" \
      --scopes tasks:read,tasks:write,events:write |
      extract_json_field token
  )
else
  # C3: mint the front-door token over HTTPS instead of a docker exec that
  # has no equivalent against a hosted deployment. Same response shape
  # (agent_id/created_at/scopes/status/token) as the CLI's own JSON output,
  # so extract_json_field works identically either way.
  #
  # No -f/--fail here: it discards the response body on a non-2xx, and the
  # body is exactly what makes a failure here actionable rather than a
  # confusing auth failure three steps downstream. Capture status and body
  # separately instead, so a non-201 is reported at the mint itself.
  FRONT_DOOR_MINT_RESPONSE=$(mktemp)
  FRONT_DOOR_MINT_STATUS=$(
    curl -sS -o "$FRONT_DOOR_MINT_RESPONSE" -w "%{http_code}" -X POST "${RUNTIME_API_BASE}/agents" \
      -H "$RUNTIME_ADMIN_HEADER" \
      -H "Content-Type: application/json" \
      -d "{\"agent_id\":\"${FRONT_DOOR_SOURCE}\",\"scopes\":[\"tasks:read\",\"tasks:write\",\"events:write\"]}"
  )
  if [ "$FRONT_DOOR_MINT_STATUS" = "409" ]; then
    echo "Minting the front-door agent \"${FRONT_DOOR_SOURCE}\" failed: an agent with that id already exists (HTTP 409)." >&2
    echo "This id includes a timestamp and should be unique per run -- a 409 here means either a clock-precision" >&2
    echo "collision with a concurrent run, or a leftover agent from an interrupted previous run. Body: $(cat "$FRONT_DOOR_MINT_RESPONSE")" >&2
    rm -f "$FRONT_DOOR_MINT_RESPONSE"
    exit 1
  fi
  if [ "$FRONT_DOOR_MINT_STATUS" != "201" ]; then
    echo "Minting the front-door agent failed (HTTP ${FRONT_DOOR_MINT_STATUS}): $(cat "$FRONT_DOOR_MINT_RESPONSE")" >&2
    rm -f "$FRONT_DOOR_MINT_RESPONSE"
    exit 1
  fi
  FRONT_DOOR_TOKEN=$(extract_json_field token < "$FRONT_DOOR_MINT_RESPONSE")
  rm -f "$FRONT_DOOR_MINT_RESPONSE"
fi
FRONT_DOOR_HEADER="Authorization: Bearer ${FRONT_DOOR_TOKEN}"
export IMPLEMENTATION_AGENT REVIEW_AGENT

write_front_door_config "$RUNTIME_MCP_URL" "$FRONT_DOOR_TOKEN"

mcp_initialize "$MCP_INITIALIZE_JSON"
assert_mcp_success "$MCP_INITIALIZE_JSON" "MCP initialize"

mcp_tools_list "$MCP_TOOLS_LIST_JSON"
assert_mcp_success "$MCP_TOOLS_LIST_JSON" "MCP tools/list"
assert_tool_list "$MCP_TOOLS_LIST_JSON"

mcp_tool_call 3 "start_task" "$(proof_payload start-task \
  --source "$FRONT_DOOR_SOURCE" \
  --summary "Front-door delegated routing proof" \
  --task-id "$POSITIVE_TASK_ID" \
  --assigned-to-env IMPLEMENTATION_AGENT \
  --project "$FRONT_DOOR_PROJECT" \
  --status blocked \
  --task-type front-door-proof)" "$POSITIVE_START_JSON"
assert_mcp_success "$POSITIVE_START_JSON" "Positive start_task"

mcp_tool_call 4 "request_task_action" "$(proof_payload request-task-action \
  --action delegate \
  --source "$FRONT_DOOR_SOURCE" \
  --task-id "$POSITIVE_TASK_ID" \
  --project "$FRONT_DOOR_PROJECT" \
  --requested-assigned-to-env REVIEW_AGENT)" "$POSITIVE_ACTION_JSON"
assert_mcp_success "$POSITIVE_ACTION_JSON" "Positive request_task_action"

mcp_tool_call 5 "get_task_team_state" "$(proof_payload get-task-team-state --project "$FRONT_DOOR_PROJECT" --task-id "$POSITIVE_TASK_ID")" "$POSITIVE_TEAM_STATE_JSON"
assert_mcp_success "$POSITIVE_TEAM_STATE_JSON" "Positive get_task_team_state"
assert_positive_mcp_readback "$POSITIVE_TEAM_STATE_JSON"

mcp_tool_call 6 "update_task" "$(proof_payload update-task \
  --task-id "$POSITIVE_TASK_ID" \
  --source "$FRONT_DOOR_SOURCE" \
  --status created \
  --content "Released for delegated execution after front-door action proof." \
  --project "$FRONT_DOOR_PROJECT")" "$POSITIVE_UPDATE_JSON"
assert_mcp_success "$POSITIVE_UPDATE_JSON" "Positive update_task"

seed_task_via_http \
  "$RUNTIME_API_BASE" \
  "$RUNTIME_ADMIN_HEADER" \
  "$NEGATIVE_REVIEW_FOR_TASK_ID" \
  "Reviewed implementation task for reviewer-isolation proof" \
  "bootstrap-proof" \
  "$FRONT_DOOR_PROJECT" \
  "$IMPLEMENTATION_AGENT" \
  "implementation" \
  "" \
  "ADR-front-door-proof-reviewed"

mcp_tool_call 7 "start_task" "$(proof_payload start-task \
  --source "$FRONT_DOOR_SOURCE" \
  --summary "Front-door reviewer-isolation escalation proof" \
  --task-id "$NEGATIVE_TASK_ID" \
  --assigned-to-env IMPLEMENTATION_AGENT \
  --project "$FRONT_DOOR_PROJECT" \
  --task-type front-door-proof \
  --phase review \
  --review-for "$NEGATIVE_REVIEW_FOR_TASK_ID")" "$NEGATIVE_START_JSON"
assert_mcp_success "$NEGATIVE_START_JSON" "Negative start_task"

mcp_tool_call 8 "request_task_action" "$(proof_payload request-task-action \
  --action review \
  --source "$FRONT_DOOR_SOURCE" \
  --task-id "$NEGATIVE_TASK_ID" \
  --project "$FRONT_DOOR_PROJECT")" "$NEGATIVE_ACTION_JSON"
assert_mcp_success "$NEGATIVE_ACTION_JSON" "Negative request_task_action"

mcp_tool_call 9 "get_task_team_state" "$(proof_payload get-task-team-state --project "$FRONT_DOOR_PROJECT" --task-id "$NEGATIVE_TASK_ID")" "$NEGATIVE_TEAM_STATE_JSON"
assert_mcp_success "$NEGATIVE_TEAM_STATE_JSON" "Negative get_task_team_state"
assert_negative_mcp_readback "$NEGATIVE_TEAM_STATE_JSON"

mcp_tool_call 10 "start_task" "$(proof_payload start-task \
  --source "$FRONT_DOOR_SOURCE" \
  --summary "Lifecycle proof implementation staged without decision readiness" \
  --task-id "$LIFECYCLE_BLOCKED_TASK_ID" \
  --assigned-to-env IMPLEMENTATION_AGENT \
  --project "$FRONT_DOOR_PROJECT" \
  --status blocked \
  --task-type front-door-proof \
  --phase implementation)" "$LIFECYCLE_BLOCKED_START_JSON"
assert_mcp_success "$LIFECYCLE_BLOCKED_START_JSON" "Lifecycle blocked start_task"

mcp_tool_call 11 "get_task_team_state" "$(proof_payload get-task-team-state --project "$FRONT_DOOR_PROJECT" --task-id "$LIFECYCLE_BLOCKED_TASK_ID")" "$LIFECYCLE_BLOCKED_TEAM_STATE_JSON"
assert_mcp_success "$LIFECYCLE_BLOCKED_TEAM_STATE_JSON" "Lifecycle blocked get_task_team_state"
assert_decision_blocked_mcp_readback "$LIFECYCLE_BLOCKED_TEAM_STATE_JSON"

mcp_tool_call 12 "update_task" "$(proof_payload update-task \
  --task-id "$LIFECYCLE_BLOCKED_TASK_ID" \
  --source "$FRONT_DOOR_SOURCE" \
  --status created \
  --content "Attempting to release implementation without decision readiness." \
  --project "$FRONT_DOOR_PROJECT" \
  --phase implementation)" "$LIFECYCLE_BLOCKED_RELEASE_JSON"
assert_mcp_tool_error_contains \
  "$LIFECYCLE_BLOCKED_RELEASE_JSON" \
  "Lifecycle blocked release update_task" \
  "Implementation tasks cannot become runnable until they link to prior design or decision work."

mcp_tool_call 13 "start_task" "$(proof_payload start-task \
  --source "$FRONT_DOOR_SOURCE" \
  --summary "Lifecycle proof implementation with explicit decision linkage" \
  --task-id "$LIFECYCLE_REWORK_TASK_ID" \
  --assigned-to-env IMPLEMENTATION_AGENT \
  --project "$FRONT_DOOR_PROJECT" \
  --status blocked \
  --task-type front-door-proof \
  --decision-ref "$LIFECYCLE_DECISION_REF" \
  --phase implementation)" "$LIFECYCLE_REWORK_IMPL_START_JSON"
assert_mcp_success "$LIFECYCLE_REWORK_IMPL_START_JSON" "Lifecycle rework implementation start_task"

mcp_tool_call 14 "get_task_team_state" "$(proof_payload get-task-team-state --project "$FRONT_DOOR_PROJECT" --task-id "$LIFECYCLE_REWORK_TASK_ID")" "$LIFECYCLE_REWORK_IMPL_TEAM_STATE_JSON"
assert_mcp_success "$LIFECYCLE_REWORK_IMPL_TEAM_STATE_JSON" "Lifecycle rework implementation get_task_team_state"

mcp_tool_call 15 "update_task" "$(proof_payload update-task \
  --task-id "$LIFECYCLE_REWORK_TASK_ID" \
  --source "$FRONT_DOOR_SOURCE" \
  --status created \
  --content "Decision-ready implementation released for execution." \
  --project "$FRONT_DOOR_PROJECT" \
  --phase implementation)" "$LIFECYCLE_REWORK_IMPL_RELEASE_JSON"
assert_mcp_success "$LIFECYCLE_REWORK_IMPL_RELEASE_JSON" "Lifecycle rework implementation release"

LIFECYCLE_REWORK_IMPLEMENTATION_JSON=$(wait_for_task_phase_status \
  "${RUNTIME_API_BASE}/tasks?project=${FRONT_DOOR_PROJECT}&task_id=${LIFECYCLE_REWORK_TASK_ID}&status=all&limit=10" \
  "$FRONT_DOOR_HEADER" \
  "$LIFECYCLE_REWORK_TASK_ID" \
  "in_progress" \
  "implementation")

mcp_tool_call 16 "start_task" "$(proof_payload start-task \
  --source "$FRONT_DOOR_SOURCE" \
  --summary "Lifecycle proof review task requesting rework" \
  --task-id "$LIFECYCLE_REWORK_REVIEW_TASK_ID" \
  --assigned-to-env REVIEW_AGENT \
  --project "$FRONT_DOOR_PROJECT" \
  --status blocked \
  --task-type front-door-proof \
  --phase review \
  --review-for "$LIFECYCLE_REWORK_TASK_ID")" "$LIFECYCLE_REWORK_REVIEW_START_JSON"
assert_mcp_success "$LIFECYCLE_REWORK_REVIEW_START_JSON" "Lifecycle rework review start_task"

mcp_tool_call 17 "record_review_verdict" "$(proof_payload record-review-verdict \
  --content "Please add one more implementation pass before closing this task." \
  --evidence review_note \
  --project "$FRONT_DOOR_PROJECT" \
  --source "$FRONT_DOOR_SOURCE" \
  --task-id "$LIFECYCLE_REWORK_REVIEW_TASK_ID" \
  --verdict rework_requested)" "$LIFECYCLE_REWORK_VERDICT_JSON"
assert_mcp_success "$LIFECYCLE_REWORK_VERDICT_JSON" "Lifecycle rework record_review_verdict"

mcp_tool_call 18 "get_task_team_state" "$(proof_payload get-task-team-state --project "$FRONT_DOOR_PROJECT" --task-id "$LIFECYCLE_REWORK_REVIEW_TASK_ID")" "$LIFECYCLE_REWORK_REVIEW_TEAM_STATE_JSON"
assert_mcp_success "$LIFECYCLE_REWORK_REVIEW_TEAM_STATE_JSON" "Lifecycle rework review get_task_team_state"
assert_rework_verdict_mcp_readback "$LIFECYCLE_REWORK_REVIEW_TEAM_STATE_JSON"

mcp_tool_call 19 "update_task" "$(proof_payload update-task \
  --task-id "$LIFECYCLE_REWORK_REVIEW_TASK_ID" \
  --source "$FRONT_DOOR_SOURCE" \
  --status created \
  --content "Review verdict recorded; releasing the review task for Coordinator follow-through." \
  --project "$FRONT_DOOR_PROJECT" \
  --phase review \
  --review-for "$LIFECYCLE_REWORK_TASK_ID")" "$LIFECYCLE_REWORK_REVIEW_RELEASE_JSON"
assert_mcp_success "$LIFECYCLE_REWORK_REVIEW_RELEASE_JSON" "Lifecycle rework review release"

LIFECYCLE_REWORK_REVIEW_JSON=$(wait_for_task_phase_status \
  "${RUNTIME_API_BASE}/tasks?project=${FRONT_DOOR_PROJECT}&task_id=${LIFECYCLE_REWORK_REVIEW_TASK_ID}&status=all&limit=10" \
  "$FRONT_DOOR_HEADER" \
  "$LIFECYCLE_REWORK_REVIEW_TASK_ID" \
  "completed" \
  "review")

LIFECYCLE_REWORK_STATE_JSON=$(wait_for_task_phase_status \
  "${RUNTIME_API_BASE}/tasks?project=${FRONT_DOOR_PROJECT}&task_id=${LIFECYCLE_REWORK_TASK_ID}&status=all&limit=10" \
  "$FRONT_DOOR_HEADER" \
  "$LIFECYCLE_REWORK_TASK_ID" \
  "rework" \
  "rework")

LIFECYCLE_REWORK_HTTP_TEAM_STATE_JSON=$(fetch_task_team_state \
  "${RUNTIME_API_BASE}/task-team-state?project=${FRONT_DOOR_PROJECT}&task_id=${LIFECYCLE_REWORK_TASK_ID}" \
  "$FRONT_DOOR_HEADER")
assert_rework_http_team_state "$LIFECYCLE_REWORK_HTTP_TEAM_STATE_JSON"

mcp_tool_call 20 "update_task" "$(proof_payload update-task \
  --task-id "$LIFECYCLE_REWORK_TASK_ID" \
  --source "$FRONT_DOOR_SOURCE" \
  --status created \
  --content "Rework is ready for another implementation pass." \
  --project "$FRONT_DOOR_PROJECT" \
  --phase implementation)" "$LIFECYCLE_REWORK_RETURN_JSON"
assert_mcp_success "$LIFECYCLE_REWORK_RETURN_JSON" "Lifecycle rework return to implementation"

LIFECYCLE_REWORK_RETURNED_JSON=$(wait_for_task_phase_status \
  "${RUNTIME_API_BASE}/tasks?project=${FRONT_DOOR_PROJECT}&task_id=${LIFECYCLE_REWORK_TASK_ID}&status=all&limit=10" \
  "$FRONT_DOOR_HEADER" \
  "$LIFECYCLE_REWORK_TASK_ID" \
  "in_progress" \
  "implementation")

mcp_tool_call 21 "start_task" "$(proof_payload start-task \
  --source "$FRONT_DOOR_SOURCE" \
  --summary "Lifecycle proof approval branch implementation" \
  --task-id "$LIFECYCLE_APPROVE_TASK_ID" \
  --assigned-to-env IMPLEMENTATION_AGENT \
  --project "$FRONT_DOOR_PROJECT" \
  --status blocked \
  --task-type front-door-proof \
  --decision-ref "$LIFECYCLE_DECISION_REF" \
  --phase implementation)" "$LIFECYCLE_APPROVE_IMPL_START_JSON"
assert_mcp_success "$LIFECYCLE_APPROVE_IMPL_START_JSON" "Lifecycle approve implementation start_task"

mcp_tool_call 22 "update_task" "$(proof_payload update-task \
  --task-id "$LIFECYCLE_APPROVE_TASK_ID" \
  --source "$FRONT_DOOR_SOURCE" \
  --status created \
  --content "Approved-branch implementation released for execution." \
  --project "$FRONT_DOOR_PROJECT" \
  --phase implementation)" "$LIFECYCLE_APPROVE_IMPL_RELEASE_JSON"
assert_mcp_success "$LIFECYCLE_APPROVE_IMPL_RELEASE_JSON" "Lifecycle approve implementation release"

LIFECYCLE_APPROVE_IMPLEMENTATION_JSON=$(wait_for_task_phase_status \
  "${RUNTIME_API_BASE}/tasks?project=${FRONT_DOOR_PROJECT}&task_id=${LIFECYCLE_APPROVE_TASK_ID}&status=all&limit=10" \
  "$FRONT_DOOR_HEADER" \
  "$LIFECYCLE_APPROVE_TASK_ID" \
  "in_progress" \
  "implementation")

mcp_tool_call 23 "start_task" "$(proof_payload start-task \
  --source "$FRONT_DOOR_SOURCE" \
  --summary "Lifecycle proof review task approving work into close" \
  --task-id "$LIFECYCLE_APPROVE_REVIEW_TASK_ID" \
  --assigned-to-env REVIEW_AGENT \
  --project "$FRONT_DOOR_PROJECT" \
  --status blocked \
  --task-type front-door-proof \
  --phase review \
  --review-for "$LIFECYCLE_APPROVE_TASK_ID")" "$LIFECYCLE_APPROVE_REVIEW_START_JSON"
assert_mcp_success "$LIFECYCLE_APPROVE_REVIEW_START_JSON" "Lifecycle approve review start_task"

mcp_tool_call 24 "record_review_verdict" "$(proof_payload record-review-verdict \
  --content "Approved for close. The implementation can move to final closure." \
  --evidence approval_link \
  --project "$FRONT_DOOR_PROJECT" \
  --source "$FRONT_DOOR_SOURCE" \
  --task-id "$LIFECYCLE_APPROVE_REVIEW_TASK_ID" \
  --verdict approved)" "$LIFECYCLE_APPROVE_VERDICT_JSON"
assert_mcp_success "$LIFECYCLE_APPROVE_VERDICT_JSON" "Lifecycle approve record_review_verdict"

mcp_tool_call 25 "update_task" "$(proof_payload update-task \
  --task-id "$LIFECYCLE_APPROVE_REVIEW_TASK_ID" \
  --source "$FRONT_DOOR_SOURCE" \
  --status created \
  --content "Review approval recorded; releasing the review task for Coordinator follow-through." \
  --project "$FRONT_DOOR_PROJECT" \
  --phase review \
  --review-for "$LIFECYCLE_APPROVE_TASK_ID")" "$LIFECYCLE_APPROVE_REVIEW_RELEASE_JSON"
assert_mcp_success "$LIFECYCLE_APPROVE_REVIEW_RELEASE_JSON" "Lifecycle approve review release"

LIFECYCLE_APPROVE_REVIEW_JSON=$(wait_for_task_phase_status \
  "${RUNTIME_API_BASE}/tasks?project=${FRONT_DOOR_PROJECT}&task_id=${LIFECYCLE_APPROVE_REVIEW_TASK_ID}&status=all&limit=10" \
  "$FRONT_DOOR_HEADER" \
  "$LIFECYCLE_APPROVE_REVIEW_TASK_ID" \
  "completed" \
  "review")

LIFECYCLE_APPROVE_CLOSE_READY_JSON=$(wait_for_task_phase_status \
  "${RUNTIME_API_BASE}/tasks?project=${FRONT_DOOR_PROJECT}&task_id=${LIFECYCLE_APPROVE_TASK_ID}&status=all&limit=10" \
  "$FRONT_DOOR_HEADER" \
  "$LIFECYCLE_APPROVE_TASK_ID" \
  "assigned" \
  "close")

mcp_tool_call 26 "log_event" "$(proof_payload log-event \
  --source "$FRONT_DOOR_SOURCE" \
  --project "$FRONT_DOOR_PROJECT" \
  --type lesson \
  --content "Close-stage lesson captured before completing the lifecycle proof task." \
  --memory-kind lesson \
  --phase close \
  --task-id "$LIFECYCLE_APPROVE_TASK_ID")" "$LIFECYCLE_APPROVE_LESSON_JSON"
assert_mcp_success "$LIFECYCLE_APPROVE_LESSON_JSON" "Lifecycle approve close lesson log_event"

LIFECYCLE_APPROVE_HTTP_TEAM_STATE_JSON=$(fetch_task_team_state \
  "${RUNTIME_API_BASE}/task-team-state?project=${FRONT_DOOR_PROJECT}&task_id=${LIFECYCLE_APPROVE_TASK_ID}" \
  "$FRONT_DOOR_HEADER")
assert_close_ready_http_team_state "$LIFECYCLE_APPROVE_HTTP_TEAM_STATE_JSON"

GATEWAY_REQUEST_PAYLOAD=$(proof_payload gateway-request \
  --project "$FRONT_DOOR_PROJECT" \
  --request-id "$GATEWAY_REQUEST_ID" \
  --task-id "$LIFECYCLE_APPROVE_TASK_ID" \
  --phase close)

GATEWAY_HTTP_STATUS=""
GATEWAY_CURL_EXIT=0
for attempt in $(seq 1 20); do
  set +e
  GATEWAY_HTTP_STATUS=$(curl -sS -o "$GATEWAY_ALLOW_RESPONSE_JSON" -w '%{http_code}' \
    -X POST "${GATEWAY_BASE}/v1/requests" \
    -H "Authorization: Bearer ${GATEWAY_CALLER_TOKEN}" \
    -H "Content-Type: application/json" \
    --data "$GATEWAY_REQUEST_PAYLOAD")
  GATEWAY_CURL_EXIT=$?
  set -e
  if [ "$GATEWAY_CURL_EXIT" -eq 0 ] && [ "$GATEWAY_HTTP_STATUS" -ge 200 ] && [ "$GATEWAY_HTTP_STATUS" -lt 300 ]; then
    break
  fi
  sleep $((attempt < 5 ? attempt : 5))
done

if [ "$GATEWAY_CURL_EXIT" -ne 0 ] || [ "$GATEWAY_HTTP_STATUS" -lt 200 ] || [ "$GATEWAY_HTTP_STATUS" -ge 300 ]; then
  echo "Gateway proof request failed with curl exit ${GATEWAY_CURL_EXIT} and HTTP ${GATEWAY_HTTP_STATUS}." >&2
  cat "$GATEWAY_ALLOW_RESPONSE_JSON" >&2 || true
  exit 1
fi
assert_gateway_success "$GATEWAY_ALLOW_RESPONSE_JSON" "$GATEWAY_REQUEST_ID"

GATEWAY_EVENTS_JSON=$(wait_for_gateway_usage_event \
  "${RUNTIME_API_BASE}/events?project=${FRONT_DOOR_PROJECT}&limit=${EVENT_FETCH_LIMIT}" \
  "$RUNTIME_ADMIN_HEADER" \
  "$GATEWAY_REQUEST_ID" \
  "$LIFECYCLE_APPROVE_TASK_ID" \
  "close")

TASKS_JSON=$(wait_for_task_status \
  "${RUNTIME_API_BASE}/tasks?project=${FRONT_DOOR_PROJECT}&task_id=${POSITIVE_TASK_ID}&status=all&limit=10" \
  "$FRONT_DOOR_HEADER" \
  "$POSITIVE_TASK_ID" \
  "in_progress")

POSITIVE_EVENTS_JSON=$(wait_for_positive_events \
  "${RUNTIME_API_BASE}/events?project=${FRONT_DOOR_PROJECT}&limit=${EVENT_FETCH_LIMIT}" \
  "$RUNTIME_ADMIN_HEADER" \
  "$POSITIVE_TASK_ID")

NEGATIVE_EVENTS_JSON=$(wait_for_negative_events \
  "${RUNTIME_API_BASE}/events?project=${FRONT_DOOR_PROJECT}&limit=${EVENT_FETCH_LIMIT}" \
  "$RUNTIME_ADMIN_HEADER" \
  "$NEGATIVE_TASK_ID")

POSITIVE_HTTP_TEAM_STATE_JSON=$(fetch_task_team_state \
  "${RUNTIME_API_BASE}/task-team-state?project=${FRONT_DOOR_PROJECT}&task_id=${POSITIVE_TASK_ID}" \
  "$FRONT_DOOR_HEADER")
assert_positive_team_state "$POSITIVE_HTTP_TEAM_STATE_JSON"

NEGATIVE_HTTP_TEAM_STATE_JSON=$(fetch_task_team_state \
  "${RUNTIME_API_BASE}/task-team-state?project=${FRONT_DOOR_PROJECT}&task_id=${NEGATIVE_TASK_ID}" \
  "$FRONT_DOOR_HEADER")
assert_negative_team_state "$NEGATIVE_HTTP_TEAM_STATE_JSON"

mcp_tool_call 27 "update_task" "$(proof_payload update-task \
  --task-id "$LIFECYCLE_APPROVE_TASK_ID" \
  --source "$FRONT_DOOR_SOURCE" \
  --status completed \
  --content "Closed after approved review and Gateway-attributed governed usage." \
  --project "$FRONT_DOOR_PROJECT" \
  --phase close)" "$LIFECYCLE_APPROVE_CLOSE_JSON"
assert_mcp_success "$LIFECYCLE_APPROVE_CLOSE_JSON" "Lifecycle approve close update_task"

LIFECYCLE_APPROVE_COMPLETED_JSON=$(wait_for_task_phase_status \
  "${RUNTIME_API_BASE}/tasks?project=${FRONT_DOOR_PROJECT}&task_id=${LIFECYCLE_APPROVE_TASK_ID}&status=all&limit=10" \
  "$FRONT_DOOR_HEADER" \
  "$LIFECYCLE_APPROVE_TASK_ID" \
  "completed" \
  "close")

export TASKS_JSON POSITIVE_EVENTS_JSON NEGATIVE_EVENTS_JSON POSITIVE_HTTP_TEAM_STATE_JSON NEGATIVE_HTTP_TEAM_STATE_JSON
export LIFECYCLE_REWORK_IMPLEMENTATION_JSON LIFECYCLE_REWORK_REVIEW_JSON LIFECYCLE_REWORK_STATE_JSON LIFECYCLE_REWORK_RETURNED_JSON
export LIFECYCLE_APPROVE_IMPLEMENTATION_JSON LIFECYCLE_APPROVE_REVIEW_JSON LIFECYCLE_APPROVE_CLOSE_READY_JSON LIFECYCLE_APPROVE_COMPLETED_JSON GATEWAY_EVENTS_JSON
write_summary \
  "$RUNTIME_MCP_URL" \
  "$FRONT_DOOR_PROJECT" \
  "$POSITIVE_TASK_ID" \
  "$NEGATIVE_TASK_ID" \
  "$NEGATIVE_REVIEW_FOR_TASK_ID" \
  "$LIFECYCLE_BLOCKED_TASK_ID" \
  "$LIFECYCLE_REWORK_TASK_ID" \
  "$LIFECYCLE_REWORK_REVIEW_TASK_ID" \
  "$LIFECYCLE_APPROVE_TASK_ID" \
  "$LIFECYCLE_APPROVE_REVIEW_TASK_ID" \
  "$GATEWAY_REQUEST_ID"
