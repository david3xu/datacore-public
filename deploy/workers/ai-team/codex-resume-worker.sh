#!/bin/sh
set -eu

if [ -z "${WORKER_RUNTIME_URL:-}" ] || [ -z "${WORKER_RUNTIME_TOKEN:-}" ]; then
  echo "WORKER_RUNTIME_URL and WORKER_RUNTIME_TOKEN are required." >&2
  exit 1
fi

if [ -z "${DATACORE_TASK_ID:-}" ] || [ -z "${DATACORE_TASK_SUMMARY:-}" ]; then
  echo "DATACORE_TASK_ID and DATACORE_TASK_SUMMARY are required." >&2
  exit 1
fi

if [ "${DATACORE_TARGET_AGENT:-}" != "codex" ]; then
  echo "DATACORE_TARGET_AGENT must be codex for the Codex resume worker." >&2
  exit 1
fi

if [ -z "${DATACORE_TASK_PROJECT:-}" ]; then
  echo "DATACORE_TASK_PROJECT is required." >&2
  exit 1
fi

CODEX_BIN="${DATACORE_CODEX_BIN:-codex}"
if ! command -v "$CODEX_BIN" >/dev/null 2>&1; then
  echo "Codex CLI not found in PATH (looked for $CODEX_BIN)." >&2
  exit 1
fi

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

export DATACORE_WORKER_RUNTIME_PACKAGE="${DATACORE_WORKER_RUNTIME_PACKAGE:-@datacore/worker-runtime}"

PROJECT="${DATACORE_TASK_PROJECT}"
TASK_TYPE="${DATACORE_TASK_TYPE:-task}"
WORKER_TOOL="${DATACORE_WORKER_TOOL:-codex}"
REQUESTED_MODE="${DATACORE_SESSION_DISPATCH_MODE:-new_session}"
REQUESTED_SESSION_ID="${DATACORE_EXTERNAL_SESSION_ID:-}"
FALLBACK_REASON="${DATACORE_SESSION_FALLBACK_REASON:-}"

TMP_DIR=$(mktemp -d)
PROMPT_FILE="$TMP_DIR/prompt.txt"
JSONL_FILE="$TMP_DIR/response.jsonl"
LAST_FILE="$TMP_DIR/last.txt"
trap 'rm -rf "$TMP_DIR"' EXIT HUP INT TERM

cat >"$PROMPT_FILE" <<EOF
${DATACORE_TASK_ID}
PROJECT: ${PROJECT}
ASSIGNED_TO: codex
TASK_TYPE: ${TASK_TYPE}
SUMMARY: ${DATACORE_TASK_SUMMARY}

You were dispatched by Datacore Coordinator.
Use the normal Datacore workflow for this task:
1. call warm_start for ${DATACORE_TASK_ID}
2. perform the work
3. update the task in Runtime yourself when complete, blocked, or failed
EOF

ACTUAL_MODE="new_session"
if [ "$REQUESTED_MODE" = "resumed" ] && [ -n "$REQUESTED_SESSION_ID" ]; then
  ACTUAL_MODE="resumed"
  "$CODEX_BIN" exec resume "$REQUESTED_SESSION_ID" --json -o "$LAST_FILE" "$(cat "$PROMPT_FILE")" >"$JSONL_FILE"
else
  if [ "$REQUESTED_MODE" = "resumed" ] && [ -z "$FALLBACK_REASON" ]; then
    FALLBACK_REASON="missing_session"
  fi
  "$CODEX_BIN" exec --json -o "$LAST_FILE" "$(cat "$PROMPT_FILE")" >"$JSONL_FILE"
fi

THREAD_ID=""
while IFS= read -r line; do
  case "$line" in
    *'"type":"thread.started"'*)
      thread_fragment=${line#*'"thread_id":"'}
      THREAD_ID=${thread_fragment%%'"'*}
      break
      ;;
  esac
done < "$JSONL_FILE"

if [ -z "$THREAD_ID" ]; then
  echo "Codex output did not include a thread.started thread_id." >&2
  exit 1
fi

if [ "$ACTUAL_MODE" = "resumed" ] && [ "$THREAD_ID" != "$REQUESTED_SESSION_ID" ]; then
  echo "Codex resumed a different thread id than requested." >&2
  exit 1
fi

NOW=$(date -u +"%Y-%m-%dT%H:%M:%SZ")
OPENED_AT="${DATACORE_SESSION_OPENED_AT:-$NOW}"
EVENT_CONTENT="Codex worker session active for task ${DATACORE_TASK_ID}."
if [ "$ACTUAL_MODE" = "resumed" ]; then
  EVENT_CONTENT="Codex resumed worker session ${THREAD_ID} for task ${DATACORE_TASK_ID}."
elif [ -n "$FALLBACK_REASON" ]; then
  EVENT_CONTENT="Codex started a new worker session for task ${DATACORE_TASK_ID} after ${FALLBACK_REASON} fallback."
fi

RESUMED_FLAG="false"
if [ "$ACTUAL_MODE" = "resumed" ]; then
  RESUMED_FLAG="true"
fi

"$BUN_BIN" -e 'const mod = await import(process.env.DATACORE_WORKER_RUNTIME_PACKAGE); process.exit(await mod.appendWorkerSessionEventMain(process.argv.slice(1)));' -- \
  --runtime-url "$WORKER_RUNTIME_URL" \
  --runtime-token "$WORKER_RUNTIME_TOKEN" \
  --project "$PROJECT" \
  --external-session-id "$THREAD_ID" \
  --tool "$WORKER_TOOL" \
  --task-id "$DATACORE_TASK_ID" \
  --opened-at "$OPENED_AT" \
  --last-used-at "$NOW" \
  --source "$DATACORE_TARGET_AGENT" \
  --content "$EVENT_CONTENT" \
  --resumed "$RESUMED_FLAG"

cat "$LAST_FILE"
