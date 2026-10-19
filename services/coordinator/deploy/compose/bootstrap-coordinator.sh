#!/bin/sh
set -eu
LOCAL_LOOPBACK_HOST=127.0.0.1

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
WORKSPACE_ROOT=$(CDPATH= cd -- "$SCRIPT_DIR/../.." && pwd)
PLATFORM_ROOT=$(CDPATH= cd -- "$WORKSPACE_ROOT/../.." && pwd)
COMPOSE_FILE="deploy/compose/docker-compose.coordinator.yml"
ENV_FILE="$SCRIPT_DIR/.env"
ENV_TEMPLATE="$SCRIPT_DIR/.env.example"
COORDINATOR_ENV_FILE="$SCRIPT_DIR/coordinator.env"
COORDINATOR_ENV_TEMPLATE="$SCRIPT_DIR/coordinator.env.example"
COMPOSE_IMAGE="docker/compose-bin@sha256:6d7c88928df9682427c7d5d0107be041e499c0f5a46760b2330274d1173faa48"

require_command() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Required command not found: $1" >&2
    exit 1
  fi
}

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

extract_json_field() {
  field="$1"
  FIELD="$field" bun -e 'const payload = JSON.parse(await Bun.stdin.text()); const value = payload[process.env.FIELD ?? ""]; if (typeof value !== "string" || value.length === 0) process.exit(1); console.log(value);'
}

build_runtime_image() {
  image="$1"
  runtime_source_dir="$2"

  if [ "${runtime_source_dir#/}" = "$runtime_source_dir" ]; then
    runtime_source_dir="$PLATFORM_ROOT/$runtime_source_dir"
  fi

  if [ ! -d "$runtime_source_dir" ]; then
    echo "Runtime source directory not found: $runtime_source_dir" >&2
    exit 1
  fi

  docker build -f "$runtime_source_dir/Dockerfile" -t "$image" "$PLATFORM_ROOT"
}

wait_for_http() {
  url="$1"
  label="$2"
  if ! bun -e 'const { waitForEndpointOk } = await import("@datacore/operator-diagnostics/operator-http"); await waitForEndpointOk(process.argv[1], { attempts: 60, intervalMs: 2000, timeoutMs: 5000 });' -- "$url"; then
    echo "Timed out waiting for $label at $url" >&2
    exit 1
  fi
}

write_bootstrap_worker_files() {
  worker_agent_id="$1"
  tmp_dir=".tmp/bootstrap-workers.$$"
  mkdir -p "$tmp_dir"
  trap 'rm -rf "$tmp_dir"' EXIT HUP INT TERM

  bun -e '
const { writeFileSync } = await import("node:fs");
writeFileSync(process.argv[1], `${JSON.stringify({
  workers: [{
    agent_id: process.argv[2],
    cli: "operator-provided",
    model_alias: "operator-provided",
    phases: ["implementation", "rework", "review"],
  }],
})}\n`);
' -- "$tmp_dir/worker-registry.json" "$worker_agent_id"

  cat >"$tmp_dir/worker-presence.json" <<'JSON'
{"contract":"launcher_session_best_effort_v1","workers":[]}
JSON

  compose_cmd -f "$COMPOSE_FILE" cp "$tmp_dir/worker-registry.json" runtime:/var/lib/datacore/worker-registry.json >/dev/null
  compose_cmd -f "$COMPOSE_FILE" cp "$tmp_dir/worker-presence.json" runtime:/var/lib/datacore/worker-presence.json >/dev/null
  rm -rf "$tmp_dir"
  trap - EXIT HUP INT TERM
}

require_command docker
require_command curl
require_command bun

cd "$WORKSPACE_ROOT"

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
for (const key of ["DATACORE_RUNTIME_IMAGE", "DATACORE_HTTP_PORT", "COORDINATOR_HTTP_PORT", "DATACORE_STORAGE_BACKEND", "DATACORE_SEARCH_BACKEND", "DATACORE_COORDINATOR_PROJECT_SCOPE", "DATACORE_COORDINATOR_AGENT_ID", "DATACORE_BOOTSTRAP_WORKER_AGENT_ID"]) {
  const override = process.env[key]?.trim();
  if (override) values[key] = override;
}
for (const key of ["DATACORE_HTTP_API_KEY", "DATACORE_ENCRYPTION_KEY", "POSTGRES_PASSWORD"]) {
  if (!String(values[key] ?? "").trim().length || String(values[key]).startsWith("change-me-")) values[key] = randomBytes(32).toString("hex");
}
values.DATACORE_DATABASE_URL = `postgres://datacore:${values.POSTGRES_PASSWORD}@postgres:5432/datacore`;
for (const key of ["DATACORE_COORDINATOR_PROJECT_SCOPE", "DATACORE_COORDINATOR_AGENT_ID", "DATACORE_BOOTSTRAP_WORKER_AGENT_ID"]) {
  if (!String(values[key] ?? "").trim()) {
    console.error(`bootstrap-coordinator: ${key} is not set; operators must configure it explicitly in the coordinator env file or environment.`);
    process.exit(2);
  }
}
const output = [];
const seen = new Set();
for (const [kind, payload] of order) {
  if (kind === "raw") output.push(payload);
  else {
    seen.add(payload);
    output.push(`${payload}=${values[payload]}`);
  }
}
for (const key of ["DATACORE_RUNTIME_IMAGE", "DATACORE_HTTP_PORT", "COORDINATOR_HTTP_PORT", "DATACORE_HTTP_API_KEY", "DATACORE_ENCRYPTION_KEY", "POSTGRES_PASSWORD", "DATACORE_DATABASE_URL", "DATACORE_STORAGE_BACKEND", "DATACORE_SEARCH_BACKEND", "DATACORE_COORDINATOR_PROJECT_SCOPE", "DATACORE_COORDINATOR_AGENT_ID", "DATACORE_BOOTSTRAP_WORKER_AGENT_ID"]) {
  if (!seen.has(key) && values[key] !== undefined) output.push(`${key}=${values[key]}`);
}
writeFileSync(path, `${output.join("\n")}\n`);
' -- "$ENV_FILE"

set -a
. "$ENV_FILE"
set +a

require_env() {
  key="$1"
  value=$(printenv "$key" || true)
  if [ -z "$value" ]; then
    echo "$key is required; provide it from the operator/door-keeper boundary." >&2
    exit 1
  fi
}

require_env DATACORE_HTTP_PORT
require_env COORDINATOR_HTTP_PORT
require_env DATACORE_STORAGE_BACKEND
require_env DATACORE_SEARCH_BACKEND
require_env DATACORE_COORDINATOR_PROJECT_SCOPE

if [ -n "${DATACORE_RUNTIME_SOURCE_DIR:-}" ]; then
  if [ -z "${DATACORE_RUNTIME_SOURCE_IMAGE:-}" ]; then
    echo "DATACORE_RUNTIME_SOURCE_IMAGE is required when DATACORE_RUNTIME_SOURCE_DIR is set." >&2
    exit 1
  fi
  DATACORE_RUNTIME_IMAGE="$DATACORE_RUNTIME_SOURCE_IMAGE"
  build_runtime_image "$DATACORE_RUNTIME_IMAGE" "$DATACORE_RUNTIME_SOURCE_DIR"
  bun "$PLATFORM_ROOT/proofs/compatibility/env.ts" update-full-platform-env \
    --env "$ENV_FILE" \
    --runtime-image "$DATACORE_RUNTIME_IMAGE" \
    --coordinator-build-context "." \
    --gateway-build-context "."
  set -a
  . "$ENV_FILE"
  set +a
fi

if [ -z "${DATACORE_RUNTIME_IMAGE:-}" ]; then
  echo "DATACORE_RUNTIME_IMAGE is required unless DATACORE_RUNTIME_SOURCE_DIR and DATACORE_RUNTIME_SOURCE_IMAGE are set." >&2
  exit 1
fi

compose_cmd -f "$COMPOSE_FILE" up -d postgres runtime
wait_for_http "http://${LOCAL_LOOPBACK_HOST}:${DATACORE_HTTP_PORT}/ready" "Runtime readiness"
write_bootstrap_worker_files "$DATACORE_BOOTSTRAP_WORKER_AGENT_ID"

# The Coordinator refuses to start without DATACORE_EXECUTOR_CONFIG_PATH, and the
# template ships it empty (82f1859 removed the old default). This quickstart
# bootstrap owns the quickstart executors, whose in-image path this is; an
# operator-provided DATACORE_EXECUTOR_CONFIG_PATH still wins.
QUICKSTART_EXECUTOR_CONFIG_PATH=/opt/datacore-platform/services/coordinator/deploy/compose/executors.quickstart.json

COORDINATOR_TOKEN=$(
  compose_cmd -f "$COMPOSE_FILE" exec -T runtime /app/datacore agent-create \
    --agent-id "$DATACORE_COORDINATOR_AGENT_ID" \
    --scopes tasks:read,tasks:write,events:read,events:write,forward_identity |
    extract_json_field token
)

WORKER_TOKEN=$(
  compose_cmd -f "$COMPOSE_FILE" exec -T runtime /app/datacore agent-create \
    --agent-id "$DATACORE_BOOTSTRAP_WORKER_AGENT_ID" \
    --scopes tasks:write,events:write |
    extract_json_field token
)

# The quickstart reviewer (the review executor's target_agent) writes as itself:
# the Runtime refuses a write whose source differs from the authenticated agent,
# so a verdict sent with the worker's token could never land.
REVIEWER_TOKEN=$(
  compose_cmd -f "$COMPOSE_FILE" exec -T runtime /app/datacore agent-create \
    --agent-id "${DATACORE_BOOTSTRAP_REVIEWER_AGENT_ID:-reviewer-main}" \
    --scopes tasks:write,events:write |
    extract_json_field token
)

bun -e '
const { readFileSync, writeFileSync } = await import("node:fs");
const [templatePath, outputPath, runtimePort, coordinatorPort, coordinatorToken, workerToken, coordinatorProjectScope, coordinatorAgentId, executorConfigPath, reviewerToken] = process.argv.slice(1);
const content = readFileSync(templatePath, "utf8")
  .replaceAll("http://runtime:43123", `http://runtime:${runtimePort}`)
  .replace("DATACORE_RUNTIME_BEARER_TOKEN=", `DATACORE_RUNTIME_BEARER_TOKEN=${coordinatorToken}`)
  .replace("DATACORE_COORDINATOR_AGENT_ID=", `DATACORE_COORDINATOR_AGENT_ID=${coordinatorAgentId}`)
  .replace("DATACORE_HTTP_PORT=44110", `DATACORE_HTTP_PORT=${coordinatorPort}`)
  .replace("WORKER_RUNTIME_URL=http://runtime:43123", `WORKER_RUNTIME_URL=http://runtime:${runtimePort}`)
  .replace("WORKER_RUNTIME_TOKEN=", `WORKER_RUNTIME_TOKEN=${workerToken}`)
  .replace("REVIEWER_RUNTIME_TOKEN=", `REVIEWER_RUNTIME_TOKEN=${reviewerToken}`)
  .replace("DATACORE_COORDINATOR_PROJECT_SCOPE=", `DATACORE_COORDINATOR_PROJECT_SCOPE=${coordinatorProjectScope}`)
  .replace("DATACORE_EXECUTOR_CONFIG_PATH=", `DATACORE_EXECUTOR_CONFIG_PATH=${executorConfigPath}`);
writeFileSync(outputPath, content);
' -- "$COORDINATOR_ENV_TEMPLATE" "$COORDINATOR_ENV_FILE" "$DATACORE_HTTP_PORT" "$COORDINATOR_HTTP_PORT" "$COORDINATOR_TOKEN" "$WORKER_TOKEN" "$DATACORE_COORDINATOR_PROJECT_SCOPE" "$DATACORE_COORDINATOR_AGENT_ID" "${DATACORE_EXECUTOR_CONFIG_PATH:-$QUICKSTART_EXECUTOR_CONFIG_PATH}" "$REVIEWER_TOKEN"

compose_cmd -f "$COMPOSE_FILE" --profile coordinator up -d --build coordinator
wait_for_http "http://${LOCAL_LOOPBACK_HOST}:${COORDINATOR_HTTP_PORT}/ready" "Coordinator readiness"

cat <<EOF
Coordinator stack is ready.

Runtime:
  http://${LOCAL_LOOPBACK_HOST}:${DATACORE_HTTP_PORT}

Coordinator probes:
  http://${LOCAL_LOOPBACK_HOST}:${COORDINATOR_HTTP_PORT}/health
  http://${LOCAL_LOOPBACK_HOST}:${COORDINATOR_HTTP_PORT}/ready

Generated files:
  $ENV_FILE
  $COORDINATOR_ENV_FILE
EOF
