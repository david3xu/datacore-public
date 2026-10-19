#!/bin/bash
set -euo pipefail
LOCAL_LOOPBACK_HOST=127.0.0.1

ROOT_DIR=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
PLATFORM_ROOT=$(CDPATH= cd -- "$ROOT_DIR/../.." && pwd)
COMPOSE_DIR="$ROOT_DIR/deploy/compose"
COMPOSE_FILE="deploy/compose/docker-compose.gateway.yml"
BOOTSTRAP_SCRIPT="$COMPOSE_DIR/bootstrap-gateway.sh"
ENV_FILE="$COMPOSE_DIR/.env"
ENV_TEMPLATE="$COMPOSE_DIR/.env.example"
COMPOSE_IMAGE="docker/compose-bin@sha256:6d7c88928df9682427c7d5d0107be041e499c0f5a46760b2330274d1173faa48"
COMPOSE_PROJECT_NAME="${DATACORE_GATEWAY_COMPOSE_PROJECT:-datacore-gateway-proof-$$}"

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
    -v "$PLATFORM_ROOT":/workspace \
    -w /workspace/services/gateway \
    "$COMPOSE_IMAGE" -p "$COMPOSE_PROJECT_NAME" "$@"
}

cleanup() {
  compose_cmd -f "$COMPOSE_FILE" --profile gateway down -v --remove-orphans >/dev/null 2>&1 || true
}

wait_for_http() {
  local url="$1"
  local label="$2"
  if ! bun -e 'const { waitForEndpointOk } = await import("@datacore/operator-diagnostics/operator-http"); await waitForEndpointOk(process.argv[1], { attempts: 60, intervalMs: 2000, timeoutMs: 5000 });' -- "$url"; then
    echo "Timed out waiting for $label at $url" >&2
    exit 1
  fi
}

allocate_ports() {
  bun "$ROOT_DIR/proofs/quickstart-proof-helpers.ts" allocate-ports --count 3
}

prepare_env() {
  if [ ! -f "$ENV_FILE" ]; then
    cp "$ENV_TEMPLATE" "$ENV_FILE"
  fi

  local allocated
  allocated=$(allocate_ports)
  # shellcheck disable=SC2086
  set -- $allocated
  local runtime_port="$1"
  local gateway_port="$2"
  local provider_port="$3"

  bun "$ROOT_DIR/proofs/quickstart-proof-helpers.ts" prepare-env \
    --env-file "$ENV_FILE" \
    --env-template "$ENV_TEMPLATE" \
    --runtime-port "$runtime_port" \
    --gateway-port "$gateway_port" \
    --provider-port "$provider_port"
}

assert_gateway_success() {
  printf '%s' "$ALLOW_RESPONSE" | bun "$ROOT_DIR/proofs/quickstart-proof-helpers.ts" assert-success \
    --request-id "$ALLOW_REQUEST_ID"
}

assert_gateway_denial() {
  printf '%s' "$DENY_RESPONSE" | bun "$ROOT_DIR/proofs/quickstart-proof-helpers.ts" assert-denial \
    --status "$DENY_STATUS" \
    --request-id "$DENY_REQUEST_ID"
}

assert_runtime_events() {
  printf '%s' "$EVENTS_JSON" | bun "$ROOT_DIR/proofs/quickstart-proof-helpers.ts" assert-events \
    --allow-request-id "$ALLOW_REQUEST_ID" \
    --deny-request-id "$DENY_REQUEST_ID"
}

trap cleanup EXIT

cd "$ROOT_DIR"

PROOF_PROJECT="${DATACORE_PROOF_PROJECT:-}"
if [ -z "$PROOF_PROJECT" ]; then
  echo "DATACORE_PROOF_PROJECT is required for the Gateway proof." >&2
  exit 1
fi
if [ -z "${DATACORE_GATEWAY_AGENT_ID:-}" ]; then
  echo "DATACORE_GATEWAY_AGENT_ID is required for the Gateway proof." >&2
  exit 1
fi
if [ -z "${DATACORE_GATEWAY_CALLER_AGENT_ID:-}" ]; then
  echo "DATACORE_GATEWAY_CALLER_AGENT_ID is required for the Gateway proof." >&2
  exit 1
fi

export DATACORE_GATEWAY_COMPOSE_PROJECT="$COMPOSE_PROJECT_NAME"
export DATACORE_WORK_PROJECT="${DATACORE_WORK_PROJECT:-${PROOF_PROJECT}}"
prepare_env
bash "$BOOTSTRAP_SCRIPT"

set -a
. "$COMPOSE_DIR/.env"
set +a

ALLOW_REQUEST_ID="gateway-proof-allow-$(date +%s)"
DENY_REQUEST_ID="gateway-proof-deny-$(date +%s)"

wait_for_http "http://${LOCAL_LOOPBACK_HOST}:${DATACORE_HTTP_PORT}/ready" "Runtime readiness"
wait_for_http "http://${LOCAL_LOOPBACK_HOST}:${GATEWAY_HTTP_PORT}/ready" "Gateway readiness"

ALLOW_RESPONSE=$(curl -fsS -X POST "http://${LOCAL_LOOPBACK_HOST}:${GATEWAY_HTTP_PORT}/v1/requests" \
  -H "Authorization: Bearer ${GATEWAY_CALLER_TOKEN}" \
  -H "Content-Type: application/json" \
  -d "{
    \"input\": \"Say hello from Gateway.\",
    \"model\": \"gpt-4o-mini\",
    \"project\": \"${PROOF_PROJECT}\",
    \"provider\": \"openai-compatible\",
    \"request_id\": \"${ALLOW_REQUEST_ID}\"
  }")

export ALLOW_RESPONSE ALLOW_REQUEST_ID
assert_gateway_success

denied_response_file=$(mktemp)
DENY_STATUS=$(curl -sS -o "$denied_response_file" -w "%{http_code}" \
  -X POST "http://${LOCAL_LOOPBACK_HOST}:${GATEWAY_HTTP_PORT}/v1/requests" \
  -H "Authorization: Bearer ${GATEWAY_CALLER_TOKEN}" \
  -H "Content-Type: application/json" \
  -d "{
    \"input\": \"This should be denied.\",
    \"model\": \"gpt-4.1\",
    \"project\": \"${PROOF_PROJECT}\",
    \"provider\": \"openai-compatible\",
    \"request_id\": \"${DENY_REQUEST_ID}\"
  }")
DENY_RESPONSE=$(cat "$denied_response_file")
rm -f "$denied_response_file"

export DENY_STATUS DENY_RESPONSE DENY_REQUEST_ID
assert_gateway_denial

EVENTS_JSON=$(curl -fsS \
  "http://${LOCAL_LOOPBACK_HOST}:${DATACORE_HTTP_PORT}/api/v1/events?project=${PROOF_PROJECT}&limit=50" \
  -H "Authorization: Bearer ${DATACORE_HTTP_API_KEY}")

export EVENTS_JSON
assert_runtime_events

curl -fsS "http://${LOCAL_LOOPBACK_HOST}:${GATEWAY_HTTP_PORT}/health" >/dev/null
curl -fsS "http://${LOCAL_LOOPBACK_HOST}:${GATEWAY_HTTP_PORT}/ready" >/dev/null

printf 'Gateway proof passed for requests %s and %s\n' \
  "$ALLOW_REQUEST_ID" "$DENY_REQUEST_ID"
