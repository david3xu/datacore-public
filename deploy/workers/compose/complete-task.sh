#!/bin/sh
set -eu

BUN_BIN="${BUN_BIN:-${BUN:-}}"
if [ -z "$BUN_BIN" ]; then
  if command -v bun >/dev/null 2>&1; then
    BUN_BIN=$(command -v bun)
  elif [ -n "${HOME:-}" ] && [ -x "${HOME}/.bun/bin/bun" ]; then
    BUN_BIN="${HOME}/.bun/bin/bun"
  else
    user_home=""
    if command -v id >/dev/null 2>&1; then
      user_home=$(eval echo "~$(id -un)" 2>/dev/null || true)
    fi
    if [ -n "$user_home" ] && [ -x "$user_home/.bun/bin/bun" ]; then
      BUN_BIN="$user_home/.bun/bin/bun"
    fi
  fi

  if [ -z "$BUN_BIN" ] && [ -x "/usr/local/bin/bun" ]; then
    BUN_BIN="/usr/local/bin/bun"
  elif [ -z "$BUN_BIN" ] && [ -x "/opt/homebrew/bin/bun" ]; then
    BUN_BIN="/opt/homebrew/bin/bun"
  elif [ -z "$BUN_BIN" ]; then
    parent_cmd=$(ps -o command= -p "$PPID" 2>/dev/null || true)
    parent_bin=$(printf '%s\n' "$parent_cmd" | awk '{print $1}')
    if [ -n "$parent_bin" ] && [ -x "$parent_bin" ] && printf '%s' "$parent_bin" | grep -q 'bun$'; then
      BUN_BIN="$parent_bin"
    fi
  fi
fi
if [ -z "$BUN_BIN" ] || [ ! -x "$BUN_BIN" ]; then
  echo "Bun executable not found. Set BUN_BIN to the Bun binary path." >&2
  exit 127
fi

if [ -z "${WORKER_RUNTIME_URL:-}" ] || [ -z "${WORKER_RUNTIME_TOKEN:-}" ]; then
  echo "WORKER_RUNTIME_URL and WORKER_RUNTIME_TOKEN are required." >&2
  exit 1
fi

if [ -z "${DATACORE_TASK_ID:-}" ]; then
  echo "DATACORE_TASK_ID is required." >&2
  exit 1
fi

if [ -z "${DATACORE_TASK_PROJECT:-}" ]; then
  echo "DATACORE_TASK_PROJECT is required." >&2
  exit 1
fi

# The Coordinator's CLI executor names the dispatched agent DATACORE_TARGET_AGENT
# (services/coordinator/src/executor/cli.ts buildChildEnv) and never sets
# DATACORE_WORKER_AGENT_ID, so without this fallback every quickstart dispatch
# exited 1 here. An explicit DATACORE_WORKER_AGENT_ID still wins.
DATACORE_WORKER_AGENT_ID="${DATACORE_WORKER_AGENT_ID:-${DATACORE_TARGET_AGENT:-}}"
if [ -z "${DATACORE_WORKER_AGENT_ID:-}" ]; then
  echo "DATACORE_WORKER_AGENT_ID (or DATACORE_TARGET_AGENT) is required." >&2
  exit 1
fi

# Inside the Coordinator image the worker runtime is a bundled file with no
# node_modules beside it, so the package name cannot resolve there. Prefer the
# bundle when present -- the same rule ai-team/dispatch-via-host-bridge.sh uses.
if [ -z "${DATACORE_WORKER_RUNTIME_PACKAGE:-}" ] && [ -f "/opt/datacore-platform/packages/worker-runtime/index.js" ]; then
  DATACORE_WORKER_RUNTIME_PACKAGE="/opt/datacore-platform/packages/worker-runtime/index.js"
fi
export DATACORE_WORKER_RUNTIME_PACKAGE="${DATACORE_WORKER_RUNTIME_PACKAGE:-@datacore/worker-runtime}"

# A review task is finished by recording its verdict: the Runtime then completes
# the review in the same write. Marking a review task completed directly is
# refused (a review cannot complete without a verdict), which is what this
# script used to do, so no compose review could ever finish. This stand-in
# reviewer always approves.
TASK_PHASE=$("$BUN_BIN" -e 'try { const context = JSON.parse(process.env.DATACORE_TASK_CONTEXT_JSON || "{}"); console.log(typeof context.phase === "string" ? context.phase : ""); } catch { console.log(""); }')
if [ "$TASK_PHASE" = "review" ]; then
  # The reviewer writes as itself. With the worker's token the Runtime refuses the
  # verdict (source differs from the authenticated agent), so require the
  # reviewer's own token rather than send a write that cannot land.
  if [ -z "${REVIEWER_RUNTIME_TOKEN:-}" ]; then
    echo "REVIEWER_RUNTIME_TOKEN is required to review as $DATACORE_WORKER_AGENT_ID." >&2
    exit 1
  fi
  DATACORE_TARGET_AGENT= "$BUN_BIN" -e 'const mod = await import(process.env.DATACORE_WORKER_RUNTIME_PACKAGE); process.exit(await mod.recordReviewVerdictMain(process.argv.slice(1)));' -- \
    --task-id "$DATACORE_TASK_ID" \
    --project "$DATACORE_TASK_PROJECT" \
    --source "$DATACORE_WORKER_AGENT_ID" \
    --verdict approved \
    --content "approved by configured reviewer" \
    --runtime-url "$WORKER_RUNTIME_URL" \
    --runtime-token "$REVIEWER_RUNTIME_TOKEN"
  printf 'reviewed:%s\n' "$DATACORE_TASK_ID"
  exit 0
fi

PAYLOAD_FILE=$(mktemp)
trap 'rm -f "$PAYLOAD_FILE"' EXIT HUP INT TERM

"$BUN_BIN" -e 'console.log(JSON.stringify({ content: "completed by configured worker", project: process.argv[1], source: process.argv[2], status: "completed" }));' "$DATACORE_TASK_PROJECT" "$DATACORE_WORKER_AGENT_ID" >"$PAYLOAD_FILE"

DATACORE_TARGET_AGENT= "$BUN_BIN" -e 'const mod = await import(process.env.DATACORE_WORKER_RUNTIME_PACKAGE); process.exit(await mod.updateTaskFromPayloadFileMain(process.argv.slice(1)));' -- \
  --payload-file "$PAYLOAD_FILE" \
  --task-id "$DATACORE_TASK_ID" \
  --runtime-url "$WORKER_RUNTIME_URL" \
  --runtime-token "$WORKER_RUNTIME_TOKEN"

printf 'completed:%s\n' "$DATACORE_TASK_ID"
