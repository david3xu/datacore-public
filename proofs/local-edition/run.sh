#!/bin/bash
set -euo pipefail
LOCAL_LOOPBACK_HOST=127.0.0.1

# ----------------------------------------------------------------------------
# Front-door token env-var-name contract
#
# This script sources `generated/client-tokens.env` (via `set -a; . ...; set +a`
# below) and references `${CLAUDE_DESKTOP_TOKEN}` in the bash bodies that
# follow. Those literal env-var names are not free-floating magic strings:
# they are the bash mirror of the typed role registry declared once at
#
#   packages/operator-diagnostics/src/local-entry/constants.ts
#     export const FRONT_DOOR_CREDENTIAL_ROLES = [
#       { role: "desktop", tokenEnvVar: "CLAUDE_DESKTOP_TOKEN", agentIdEnvVar: "CLAUDE_DESKTOP_AGENT_ID" },
#       { role: "code",    tokenEnvVar: "CLAUDE_CODE_TOKEN",    agentIdEnvVar: "CLAUDE_CODE_AGENT_ID" },
#     ];
#
# Bash cannot import TypeScript, so we document the contract here instead
# of deriving the names at runtime. Per the auto-workflow hardening plan's
# displacement-grep rule (developer-instructions revision 2), a documented
# bash reference of this shape is the prescribed migration target for this
# file; it is *not* an unmigrated consumer.
#
# If FRONT_DOOR_CREDENTIAL_ROLES ever changes the tokenEnvVar or
# agentIdEnvVar string for any role, this script must be updated in lock-step
# with the bundle generator that writes the env file.
# ----------------------------------------------------------------------------

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname "$0")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/../.." && pwd)
WORKSPACE_ROOT="$ROOT_DIR"

if [ $# -gt 1 ]; then
  echo "Usage: $0 [bundle-archive.tar.gz]" >&2
  exit 1
fi

if [ $# -eq 1 ]; then
  BUNDLE_ARCHIVE="$1"
else
  latest_archive=$(find "$WORKSPACE_ROOT/dist/local-edition" -maxdepth 1 -type f -name 'datacore-local-edition-*.tar.gz' | sort | tail -n 1 || true)
  if [ -z "${latest_archive:-}" ]; then
    echo "No Local Edition bundle archive found. Build one first." >&2
    exit 1
  fi
  BUNDLE_ARCHIVE="$latest_archive"
fi

if [ ! -f "$BUNDLE_ARCHIVE" ]; then
  echo "Bundle archive not found: $BUNDLE_ARCHIVE" >&2
  exit 1
fi

require_command() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Required command not found: $1" >&2
    exit 1
  fi
}

require_command docker
require_command tar
require_command curl
require_command bun
require_command awk

proof_root=$(mktemp -d "${HOME}/.datacore-local-proof.XXXXXX")
proof_project="datacore-local-proof-$$"
bundle_root=""
RUNTIME_MCP_URL=""
export DATACORE_LOCAL_COMPOSE_CACHE_ROOT="$proof_root/compose-workspaces"
read runtime_port coordinator_port gateway_port provider_port <<EOF
$(bun "$WORKSPACE_ROOT/proofs/local-edition/proof.ts" allocate-ports --count 4)
EOF

dump_diagnostics() {
  echo "proof: diagnostics for $proof_project" >&2
  docker ps -a --filter "name=$proof_project" --format 'container={{.Names}} status={{.Status}} image={{.Image}}' >&2 || true

  for container in $(docker ps -a --filter "name=$proof_project" --format '{{.Names}}'); do
    echo "--- docker logs: $container ---" >&2
    docker logs --tail=200 "$container" >&2 || true
  done
}

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    dump_diagnostics
  fi
  if [ -n "$bundle_root" ] && [ -d "$bundle_root" ]; then
    (
      cd "$bundle_root"
      DATACORE_LOCAL_COMPOSE_PROJECT="$proof_project" ./uninstall-datacore-local.sh --purge-data >/dev/null 2>&1
    ) || true
  fi
  rm -rf "$proof_root"
  exit "$status"
}

trap cleanup EXIT

tar -C "$proof_root" -xzf "$BUNDLE_ARCHIVE"
bundle_root=$(find "$proof_root" -mindepth 1 -maxdepth 1 -type d | head -n 1)

if [ -z "${bundle_root:-}" ] || [ ! -d "$bundle_root" ]; then
  echo "Failed to extract Local Edition bundle from $BUNDLE_ARCHIVE" >&2
  exit 1
fi

cd "$bundle_root"
cp .env.example .env

bun "$WORKSPACE_ROOT/proofs/local-edition/proof.ts" update-env \
  --env "$bundle_root/.env" \
  --home "$proof_root/home" \
  --project "$proof_project" \
  --workspace-root "$bundle_root" \
  --runtime-port "$runtime_port" \
  --coordinator-port "$coordinator_port" \
  --gateway-port "$gateway_port" \
  --provider-port "$provider_port"

DATACORE_LOCAL_COMPOSE_PROJECT="$proof_project" ./install-datacore-local.sh
curl -fsS "http://${LOCAL_LOOPBACK_HOST}:${runtime_port}/ready" >/dev/null
curl -fsS "http://${LOCAL_LOOPBACK_HOST}:${coordinator_port}/ready" >/dev/null
curl -fsS "http://${LOCAL_LOOPBACK_HOST}:${gateway_port}/ready" >/dev/null
DATACORE_LOCAL_COMPOSE_PROJECT="$proof_project" ./status-datacore-local.sh >/dev/null
RUNTIME_MCP_URL="http://${LOCAL_LOOPBACK_HOST}:${runtime_port}/mcp"

set -a
. ./generated/client-tokens.env
set +a
if [ -z "${DATACORE_LOCAL_PROOF_WORKER_AGENT_ID:-}" ] || [ -z "${DATACORE_LOCAL_PROOF_WORKER_LAUNCHER:-}" ] || [ -z "${DATACORE_LOCAL_PROOF_WORKER_MODEL_ALIAS:-}" ]; then
  read DATACORE_LOCAL_PROOF_WORKER_AGENT_ID DATACORE_LOCAL_PROOF_WORKER_LAUNCHER DATACORE_LOCAL_PROOF_WORKER_MODEL_ALIAS <<EOF
$(bun -e 'const registry=await Bun.file("generated/azure-worker-registry.json").json(); const worker=(registry.workers||[]).find((entry)=>entry?.agent_id==="codex-worker@gpt-6-luna" && entry.cli && entry.model_alias); if (!worker) process.exit(1); console.log(`${worker.agent_id} ${worker.cli} ${worker.model_alias}`);')
EOF
  export DATACORE_LOCAL_PROOF_WORKER_AGENT_ID DATACORE_LOCAL_PROOF_WORKER_LAUNCHER DATACORE_LOCAL_PROOF_WORKER_MODEL_ALIAS
fi
if [ -z "${CLAUDE_DESKTOP_AGENT_ID:-}" ]; then
  echo "CLAUDE_DESKTOP_AGENT_ID is required in generated/client-tokens.env." >&2
  exit 1
fi
if [ -z "${CLAUDE_CODE_AGENT_ID:-}" ]; then
  echo "CLAUDE_CODE_AGENT_ID is required in generated/client-tokens.env." >&2
  exit 1
fi
if [ -z "${CLAUDE_CODE_TOKEN:-}" ]; then
  echo "CLAUDE_CODE_TOKEN is required in generated/client-tokens.env." >&2
  exit 1
fi
if [ -z "${DATACORE_LOCAL_PROOF_WORKER_AGENT_ID:-}" ]; then
  echo "DATACORE_LOCAL_PROOF_WORKER_AGENT_ID is required for the Local Edition proof." >&2
  exit 1
fi
if [ -z "${DATACORE_LOCAL_PROOF_WORKER_LAUNCHER:-}" ]; then
  echo "DATACORE_LOCAL_PROOF_WORKER_LAUNCHER is required for the Local Edition proof." >&2
  exit 1
fi
if [ -z "${DATACORE_LOCAL_PROOF_WORKER_MODEL_ALIAS:-}" ]; then
  echo "DATACORE_LOCAL_PROOF_WORKER_MODEL_ALIAS is required for the Local Edition proof." >&2
  exit 1
fi

echo "proof: validate claude desktop config"
bun "$WORKSPACE_ROOT/proofs/local-edition/proof.ts" assert-claude-desktop-config --path "generated/claude-desktop.mcp.json"

echo "proof: validate generated worker registry"
bun "$WORKSPACE_ROOT/proofs/local-edition/proof.ts" assert-generated-worker-registry --path "generated/azure-worker-registry.json"

echo "proof: validate runtime worker registry mirror"
bun "$WORKSPACE_ROOT/proofs/local-edition/proof.ts" assert-runtime-worker-registry \
  --generated "generated/azure-worker-registry.json" \
  --runtime "$proof_root/home/runtime/worker-registry.json"

echo "proof: query registered workers through MCP"
workers_registered_payload=$(bun "$WORKSPACE_ROOT/proofs/local-edition/proof.ts" mcp-tool-call \
  --runtime-url "$RUNTIME_MCP_URL" \
  --token "${CLAUDE_DESKTOP_TOKEN}" \
  --id 21 \
  --tool-name get_workers \
  --arguments-json '{"state":"registered"}')
printf '%s' "$workers_registered_payload" | bun "$WORKSPACE_ROOT/proofs/local-edition/proof.ts" assert-registered-workers

echo "proof: publish live worker presence and query MCP"
bun ./support/update-worker-presence.js \
  "$proof_root/home/runtime/worker-presence.json" \
  set \
  "$DATACORE_LOCAL_PROOF_WORKER_AGENT_ID" \
  "$DATACORE_LOCAL_PROOF_WORKER_LAUNCHER" \
  "$DATACORE_LOCAL_PROOF_WORKER_LAUNCHER" \
  "$DATACORE_LOCAL_PROOF_WORKER_MODEL_ALIAS" \
  "424242"

workers_live_payload=$(bun "$WORKSPACE_ROOT/proofs/local-edition/proof.ts" wait-live-worker \
  --runtime-url "$RUNTIME_MCP_URL" \
  --token "${CLAUDE_DESKTOP_TOKEN}" \
  --agent-id "$DATACORE_LOCAL_PROOF_WORKER_AGENT_ID")
printf '%s' "$workers_live_payload" | bun "$WORKSPACE_ROOT/proofs/local-edition/proof.ts" assert-live-worker

echo "proof: validate lifecycle-operator auto workflow over Runtime truth"
bun "$WORKSPACE_ROOT/proofs/auto-workflow/proof.ts" run \
  --runtime-url "http://${LOCAL_LOOPBACK_HOST}:${runtime_port}/mcp" \
  --token "${CLAUDE_CODE_TOKEN}" \
  --source "$CLAUDE_CODE_AGENT_ID" \
  --project "$proof_project" \
  --assigned-to "$DATACORE_LOCAL_PROOF_WORKER_AGENT_ID" >/dev/null

bun ./support/update-worker-presence.js \
  "$proof_root/home/runtime/worker-presence.json" \
  clear \
  "$DATACORE_LOCAL_PROOF_WORKER_AGENT_ID" \
  "424242"

echo "proof: validate Local Edition memory capture hook"
disabled_output=$(./support/datacore-local-memory-capture.sh \
  --content "Disabled Local Edition memory hook proof observation." 2>&1)
if [[ "$disabled_output" != *"memory capture is disabled"* ]]; then
  echo "Local Edition memory capture hook did not report disabled default." >&2
  exit 1
fi

DATACORE_MEMORY_CAPTURE_ENABLED=1 ./support/datacore-local-memory-capture.sh \
  --source "$CLAUDE_DESKTOP_AGENT_ID" \
  --content "Local Edition memory hook proof observation." \
  --timeout 3 \
  --memory-kind observation \
  --origin-client local-edition-proof \
  --origin-session-id local-edition-memory-proof \
  --redaction-state no_sensitive_content \
  --strict >/dev/null

memory_search_payload=$(bun "$WORKSPACE_ROOT/proofs/local-edition/proof.ts" mcp-tool-call \
  --runtime-url "$RUNTIME_MCP_URL" \
  --token "${CLAUDE_DESKTOP_TOKEN}" \
  --id 23 \
  --tool-name search \
  --arguments-json "$(bun -e 'console.log(JSON.stringify({ query: "Local Edition memory hook proof observation", retrieval: "memory", memory_kind: "observation", source: process.argv[1], project: process.argv[2] }))' -- "$CLAUDE_DESKTOP_AGENT_ID" "$proof_project")")
printf '%s' "$memory_search_payload" | bun "$WORKSPACE_ROOT/proofs/local-edition/proof.ts" assert-memory-search

echo "proof: validate Local Edition memory compression and warm-start"
bun ./support/compress-memory-observations.js \
  --runtime-url "http://${LOCAL_LOOPBACK_HOST}:${runtime_port}/mcp" \
  --token "${CLAUDE_DESKTOP_TOKEN}" \
  --project "$proof_project" \
  --timeout 3 \
  --limit 10 \
  --origin-session-id local-edition-memory-proof \
  --origin-client local-edition-proof \
  --output-source "$CLAUDE_DESKTOP_AGENT_ID" \
  --redaction-state redacted \
  --strict >/dev/null

memory_briefing_payload=$(bun "$WORKSPACE_ROOT/proofs/local-edition/proof.ts" mcp-tool-call \
  --runtime-url "$RUNTIME_MCP_URL" \
  --token "${CLAUDE_DESKTOP_TOKEN}" \
  --id 24 \
  --tool-name search \
  --arguments-json "$(bun -e 'console.log(JSON.stringify({ query: "Local Edition memory hook proof observation", retrieval: "memory", memory_kind: "session_briefing", compression_source: "worker", origin_session_id: "local-edition-memory-proof", project: process.argv[1] }))' -- "$proof_project")")
printf '%s' "$memory_briefing_payload" | bun "$WORKSPACE_ROOT/proofs/local-edition/proof.ts" assert-memory-briefing

warm_start_payload=$(bun "$WORKSPACE_ROOT/proofs/local-edition/proof.ts" mcp-tool-call \
  --runtime-url "$RUNTIME_MCP_URL" \
  --token "${CLAUDE_DESKTOP_TOKEN}" \
  --id 25 \
  --tool-name warm_start \
  --arguments-json "{\"agent\":\"claude-code\",\"project\":\"${proof_project}\",\"limit\":10}")
printf '%s' "$warm_start_payload" | bun "$WORKSPACE_ROOT/proofs/local-edition/proof.ts" assert-warm-start

if command -v claude >/dev/null 2>&1; then
  echo "proof: validate claude code connection helper"
  mkdir -p "$proof_root/claude-home"
  HOME="$proof_root/claude-home" ./connect-claude-code.sh >/dev/null
  bun "$WORKSPACE_ROOT/proofs/local-edition/proof.ts" assert-claude-code-config \
    --path "$proof_root/claude-home/.claude.json" \
    --runtime-port "$runtime_port" \
    --cwd "$(pwd)"
fi

echo "proof: restart local edition"
DATACORE_LOCAL_COMPOSE_PROJECT="$proof_project" ./stop-datacore-local.sh
DATACORE_LOCAL_COMPOSE_PROJECT="$proof_project" ./start-datacore-local.sh
curl -fsS "http://${LOCAL_LOOPBACK_HOST}:${runtime_port}/ready" >/dev/null
curl -fsS "http://${LOCAL_LOOPBACK_HOST}:${coordinator_port}/ready" >/dev/null
curl -fsS "http://${LOCAL_LOOPBACK_HOST}:${gateway_port}/ready" >/dev/null

backup_output=$(DATACORE_LOCAL_COMPOSE_PROJECT="$proof_project" ./backup-datacore-local.sh)
backup_path=$(printf '%s\n' "$backup_output" | awk '/Backup written to / {print $4}')
if [ -z "${backup_path:-}" ] || [ ! -f "$backup_path" ]; then
  echo "Local Edition proof did not produce a backup archive." >&2
  exit 1
fi

DATACORE_LOCAL_COMPOSE_PROJECT="$proof_project" ./uninstall-datacore-local.sh --purge-data

if [ -d "$proof_root/home" ]; then
  echo "Local Edition proof expected the data home to be removed." >&2
  exit 1
fi

echo "Local Edition real install proof passed for $BUNDLE_ARCHIVE"
