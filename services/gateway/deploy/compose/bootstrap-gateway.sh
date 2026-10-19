#!/bin/bash
set -euo pipefail
LOCAL_LOOPBACK_HOST=127.0.0.1

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
GATEWAY_ROOT=$(CDPATH= cd -- "$SCRIPT_DIR/../.." && pwd)
PLATFORM_ROOT=$(CDPATH= cd -- "$GATEWAY_ROOT/../.." && pwd)
COMPOSE_FILE="deploy/compose/docker-compose.gateway.yml"
ENV_FILE="$SCRIPT_DIR/.env"
ENV_TEMPLATE="$SCRIPT_DIR/.env.example"
GATEWAY_ENV_FILE="$SCRIPT_DIR/gateway.env"
GATEWAY_ENV_TEMPLATE="$SCRIPT_DIR/gateway.env.example"
COMPOSE_IMAGE="docker/compose-bin@sha256:6d7c88928df9682427c7d5d0107be041e499c0f5a46760b2330274d1173faa48"
COMPOSE_PROJECT_NAME="${DATACORE_GATEWAY_COMPOSE_PROJECT:-datacore-gateway}"

require_command() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Required command not found: $1" >&2
    exit 1
  fi
}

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

extract_json_field() {
  local field="$1"
  FIELD="$field" bun -e 'const payload = JSON.parse(await Bun.stdin.text()); const value = payload[process.env.FIELD ?? ""]; if (typeof value !== "string" || value.length === 0) process.exit(1); console.log(value);'
}

wait_for_http() {
  local url="$1"
  local label="$2"
  if ! bun -e 'const { waitForEndpointOk } = await import("@datacore/operator-diagnostics/operator-http"); await waitForEndpointOk(process.argv[1], { attempts: 60, intervalMs: 2000, timeoutMs: 5000 });' -- "$url"; then
    echo "Timed out waiting for $label at $url" >&2
    exit 1
  fi
}

build_runtime_image() {
  local image="$1"
  local runtime_source_dir="$2"
  local monorepo_runtime_dir="$PLATFORM_ROOT/services/runtime"

  if [ "$runtime_source_dir" = "$monorepo_runtime_dir" ]; then
    docker build --no-cache -f "$monorepo_runtime_dir/Dockerfile" -t "$image" "$PLATFORM_ROOT"
    return
  fi

  docker build -t "$image" "$runtime_source_dir"
}

require_command docker
require_command curl
require_command bun

cd "$GATEWAY_ROOT"

if [ ! -f "$ENV_FILE" ]; then
  cp "$ENV_TEMPLATE" "$ENV_FILE"
fi

bun -e '
const { randomBytes } = await import("node:crypto");
const { readFileSync, writeFileSync } = await import("node:fs");
const path = process.argv[1];
const lines = readFileSync(path, "utf8").split(/\r?\n/u);
if (lines.at(-1) === "") lines.pop();
const values = {};
const order = [];
for (const line of lines) {
  const stripped = line.trim();
  if (!stripped || stripped.startsWith("#") || !line.includes("=")) {
    order.push(["raw", line]);
    continue;
  }
  const index = line.indexOf("=");
  const key = line.slice(0, index).trim();
  values[key] = line.slice(index + 1);
  order.push(["key", key]);
}
for (const key of ["DATACORE_GATEWAY_AGENT_ID", "DATACORE_GATEWAY_CALLER_AGENT_ID", "DATACORE_WORK_PROJECT"]) {
  const override = process.env[key]?.trim();
  if (override) values[key] = override;
}
for (const key of ["DATACORE_HTTP_API_KEY", "DATACORE_ENCRYPTION_KEY", "POSTGRES_PASSWORD", "PROVIDER_STUB_API_KEY"]) {
  if (!String(values[key] ?? "").trim().length || String(values[key]).startsWith("change-me-")) values[key] = randomBytes(32).toString("hex");
}
values.DATACORE_DATABASE_URL = `postgres://datacore:${values.POSTGRES_PASSWORD}@postgres:5432/datacore`;
const output = [];
const seen = new Set();
for (const [kind, payload] of order) {
  if (kind === "raw") output.push(payload);
  else {
    seen.add(payload);
    output.push(`${payload}=${values[payload]}`);
  }
}
for (const key of ["DATACORE_RUNTIME_IMAGE", "DATACORE_HTTP_PORT", "GATEWAY_HTTP_PORT", "PROVIDER_STUB_PORT", "DATACORE_GATEWAY_AGENT_ID", "DATACORE_GATEWAY_CALLER_AGENT_ID", "POSTGRES_PASSWORD", "DATACORE_HTTP_API_KEY", "DATACORE_ENCRYPTION_KEY", "DATACORE_STORAGE_BACKEND", "DATACORE_SEARCH_BACKEND", "DATACORE_WORK_PROJECT", "DATACORE_DATABASE_URL", "PROVIDER_STUB_API_KEY"]) {
  if (!seen.has(key) && values[key] !== undefined) output.push(`${key}=${values[key]}`);
}
writeFileSync(path, `${output.join("\n")}\n`);
' -- "$ENV_FILE"

set -a
. "$ENV_FILE"
set +a

require_env() {
  local key="$1"
  if [ -z "${!key:-}" ]; then
    echo "$key is required; provide it from the operator/door-keeper boundary." >&2
    exit 1
  fi
}

require_env DATACORE_GATEWAY_AGENT_ID
require_env DATACORE_GATEWAY_CALLER_AGENT_ID
require_env DATACORE_WORK_PROJECT
require_env DATACORE_HTTP_PORT
require_env GATEWAY_HTTP_PORT
require_env PROVIDER_STUB_PORT
require_env DATACORE_STORAGE_BACKEND
require_env DATACORE_SEARCH_BACKEND

RUNTIME_SOURCE_DIR="${DATACORE_RUNTIME_SOURCE_DIR:-}"
if [ -n "$RUNTIME_SOURCE_DIR" ] && [ -d "$RUNTIME_SOURCE_DIR" ]; then
  RUNTIME_SOURCE_DIR=$(CDPATH= cd -- "$RUNTIME_SOURCE_DIR" && pwd)
fi

if [ -z "${DATACORE_RUNTIME_IMAGE:-}" ]; then
  if [ -z "$RUNTIME_SOURCE_DIR" ]; then
    echo "Set DATACORE_RUNTIME_IMAGE or provide DATACORE_RUNTIME_SOURCE_DIR." >&2
    exit 1
  fi
  if [ -z "${DATACORE_RUNTIME_SOURCE_IMAGE:-}" ]; then
    echo "DATACORE_RUNTIME_SOURCE_IMAGE is required when DATACORE_RUNTIME_SOURCE_DIR is set." >&2
    exit 1
  fi
  DATACORE_RUNTIME_IMAGE="$DATACORE_RUNTIME_SOURCE_IMAGE"
  build_runtime_image "$DATACORE_RUNTIME_IMAGE" "$RUNTIME_SOURCE_DIR"
  bun -e '
const { readFileSync, writeFileSync } = await import("node:fs");
const [path, runtimeImage] = process.argv.slice(1);
const lines = readFileSync(path, "utf8").split(/\r?\n/u).filter((line, index, array) => index < array.length - 1 || line !== "");
let replaced = false;
const updated = lines.map((line) => {
  if (line.startsWith("DATACORE_RUNTIME_IMAGE=")) {
    replaced = true;
    return `DATACORE_RUNTIME_IMAGE=${runtimeImage}`;
  }
  return line;
});
if (!replaced) updated.push(`DATACORE_RUNTIME_IMAGE=${runtimeImage}`);
writeFileSync(path, `${updated.join("\n")}\n`);
' -- "$ENV_FILE" "$DATACORE_RUNTIME_IMAGE"
fi

compose_cmd -f "$COMPOSE_FILE" up -d postgres runtime
wait_for_http "http://${LOCAL_LOOPBACK_HOST}:${DATACORE_HTTP_PORT}/ready" "Runtime readiness"

GATEWAY_TOKEN=$(
  compose_cmd -f "$COMPOSE_FILE" exec -T runtime /app/datacore agent-create \
    --agent-id "$DATACORE_GATEWAY_AGENT_ID" \
    --scopes events:write,forward_identity |
    extract_json_field token
)

CALLER_TOKEN=$(
  compose_cmd -f "$COMPOSE_FILE" exec -T runtime /app/datacore agent-create \
    --agent-id "$DATACORE_GATEWAY_CALLER_AGENT_ID" \
    --scopes events:read |
    extract_json_field token
)

bun -e '
const { readFileSync, writeFileSync } = await import("node:fs");
const [templatePath, outputPath, runtimePort, gatewayPort, providerPort, gatewayToken, providerKey, gatewayAgentId, gatewayCallerAgentId] = process.argv.slice(1);
const policy = JSON.stringify({
  default_action: "deny",
  rules: [{
    agents: [gatewayCallerAgentId],
    models: ["gpt-4o-mini"],
    providers: ["openai-compatible"],
    rule_id: "operator-supplied-caller-openai-compatible",
  }],
});
const content = readFileSync(templatePath, "utf8")
  .replaceAll("http://runtime:43123", `http://runtime:${runtimePort}`)
  .replace("DATACORE_RUNTIME_BEARER_TOKEN=", `DATACORE_RUNTIME_BEARER_TOKEN=${gatewayToken}`)
  .replace("DATACORE_GATEWAY_AGENT_ID=", `DATACORE_GATEWAY_AGENT_ID=${gatewayAgentId}`)
  .replace("DATACORE_GATEWAY_POLICY_JSON=", `DATACORE_GATEWAY_POLICY_JSON=${policy}`)
  .replace("DATACORE_GATEWAY_PROVIDER_API_KEY=", `DATACORE_GATEWAY_PROVIDER_API_KEY=${providerKey}`)
  .replace("http://provider:43111", `http://provider:${providerPort}`)
  .replace("DATACORE_HTTP_PORT=4210", `DATACORE_HTTP_PORT=${gatewayPort}`);
writeFileSync(outputPath, content);
' -- "$GATEWAY_ENV_TEMPLATE" "$GATEWAY_ENV_FILE" \
  "$DATACORE_HTTP_PORT" "$GATEWAY_HTTP_PORT" "$PROVIDER_STUB_PORT" \
  "$GATEWAY_TOKEN" "$PROVIDER_STUB_API_KEY" "$DATACORE_GATEWAY_AGENT_ID" "$DATACORE_GATEWAY_CALLER_AGENT_ID"

bun -e '
const { readFileSync, writeFileSync } = await import("node:fs");
const [path, callerToken] = process.argv.slice(1);
const lines = readFileSync(path, "utf8").split(/\r?\n/u).filter((line, index, array) => index < array.length - 1 || line !== "");
let replaced = false;
const updated = lines.map((line) => {
  if (line.startsWith("GATEWAY_CALLER_TOKEN=")) {
    replaced = true;
    return `GATEWAY_CALLER_TOKEN=${callerToken}`;
  }
  return line;
});
if (!replaced) updated.push(`GATEWAY_CALLER_TOKEN=${callerToken}`);
writeFileSync(path, `${updated.join("\n")}\n`);
' -- "$ENV_FILE" "$CALLER_TOKEN"

compose_cmd -f "$COMPOSE_FILE" --profile gateway up -d --build provider gateway
wait_for_http "http://${LOCAL_LOOPBACK_HOST}:${GATEWAY_HTTP_PORT}/ready" "Gateway readiness"

cat <<EOF
Gateway quickstart stack is ready.

Runtime:
  http://${LOCAL_LOOPBACK_HOST}:${DATACORE_HTTP_PORT}

Gateway probes:
  http://${LOCAL_LOOPBACK_HOST}:${GATEWAY_HTTP_PORT}/health
  http://${LOCAL_LOOPBACK_HOST}:${GATEWAY_HTTP_PORT}/ready

Generated files:
  $ENV_FILE
  $GATEWAY_ENV_FILE
EOF
