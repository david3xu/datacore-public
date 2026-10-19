#!/bin/sh
set -eu

BUN_BIN="${BUN_BIN:-${BUN:-}}"
CURL_BIN="${CURL_BIN:-/usr/bin/curl}"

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

if [ ! -x "$CURL_BIN" ]; then
  echo "curl executable not found at $CURL_BIN." >&2
  exit 127
fi

if [ -z "${DATACORE_WORKER_BRIDGE_URL:-}" ]; then
  echo "DATACORE_WORKER_BRIDGE_URL is required." >&2
  exit 1
fi

if [ -z "${DATACORE_WORKER_BRIDGE_TOKEN:-}" ]; then
  echo "DATACORE_WORKER_BRIDGE_TOKEN is required." >&2
  exit 1
fi

if [ -z "${DATACORE_TARGET_AGENT:-}" ]; then
  echo "DATACORE_TARGET_AGENT is required." >&2
  exit 1
fi

if [ -z "${DATACORE_TASK_ID:-}" ] || [ -z "${DATACORE_TASK_SUMMARY:-}" ]; then
  echo "DATACORE_TASK_ID and DATACORE_TASK_SUMMARY are required." >&2
  exit 1
fi

if [ -z "${WORKER_RUNTIME_URL:-}" ]; then
  echo "WORKER_RUNTIME_URL is required." >&2
  exit 1
fi

if [ -z "${DATACORE_TASK_PROJECT:-}" ]; then
  echo "DATACORE_TASK_PROJECT is required." >&2
  exit 1
fi

if [ -z "${DATACORE_RUNTIME_BEARER_TOKEN:-}" ]; then
  echo "DATACORE_RUNTIME_BEARER_TOKEN is required for host bridge dispatch acknowledgements." >&2
  exit 1
fi

if [ -z "${DATACORE_WORKER_RUNTIME_PACKAGE:-}" ] && [ -f "/opt/datacore-platform/packages/worker-runtime/index.js" ]; then
  DATACORE_WORKER_RUNTIME_PACKAGE="/opt/datacore-platform/packages/worker-runtime/index.js"
fi
export DATACORE_WORKER_RUNTIME_PACKAGE="${DATACORE_WORKER_RUNTIME_PACKAGE:-@datacore/worker-runtime}"

PAYLOAD_FILE=$(mktemp)
RESPONSE_FILE=$(mktemp)
UPDATE_FILE=$(mktemp)
trap 'rm -f "$PAYLOAD_FILE" "$RESPONSE_FILE" "$UPDATE_FILE"' EXIT HUP INT TERM

"$BUN_BIN" -e '
const { writeFileSync } = require("node:fs");
const path = process.argv[1];
const payload = {
  agent_id: process.env.DATACORE_TARGET_AGENT,
  project: process.env.DATACORE_TASK_PROJECT,
  summary: process.env.DATACORE_RECOVERY_CONTINUE_PROMPT
    ? `${process.env.DATACORE_TASK_SUMMARY}\n\nRECOVERY CONTINUE INSTRUCTION:\n${process.env.DATACORE_RECOVERY_CONTINUE_PROMPT}`
    : process.env.DATACORE_TASK_SUMMARY,
  task_id: process.env.DATACORE_TASK_ID,
  task_type: process.env.DATACORE_TASK_TYPE || "task",
};
const parsedContext = JSON.parse(process.env.DATACORE_TASK_CONTEXT_JSON || "{}");
if (parsedContext && typeof parsedContext === "object" && !Array.isArray(parsedContext)) {
  if (parsedContext.workspace_intent && typeof parsedContext.workspace_intent === "object" && !Array.isArray(parsedContext.workspace_intent)) {
    payload.workspace_intent = parsedContext.workspace_intent;
  }
  // Forward task_complexity (Lever B model tiering, sub-phase 3 of
  // the token-spend roadmap). When set on the task context either by
  // the operator at task creation or by the escalation watchdog in
  // the Coordinator when re-dispatching as complex, the bridge uses
  // it to apply or skip applyComplexityTiering. Only forwarded when
  // the value is one of the two allowed literals; anything else is
  // dropped so the bridge falls back to its conservative default.
  // Apostrophes are avoided in this comment deliberately because the
  // entire bun -e script runs inside a bash single-quoted string and
  // any embedded apostrophe would terminate that string and break
  // shell parsing.
  if (parsedContext.task_complexity === "routine" || parsedContext.task_complexity === "complex") {
    payload.task_complexity = parsedContext.task_complexity;
  }
}
if (process.env.DATACORE_EXTERNAL_SESSION_ID) payload.external_session_id = process.env.DATACORE_EXTERNAL_SESSION_ID;
if (process.env.DATACORE_SESSION_DISPATCH_MODE) payload.session_dispatch_mode = process.env.DATACORE_SESSION_DISPATCH_MODE;
// Forward session opened_at alongside external_session_id so the bridge
// wrapper cleanup trap can emit a worker_session(state=closed) event
// with a real opened_at on worker exit (resumed sessions only). For
// new sessions the bridge never sees the codex thread id, so the
// close stays a prompt obligation on the worker side. Apostrophes are
// avoided in this block deliberately because the entire bun -e script
// runs inside a bash single-quoted string and any embedded apostrophe
// would terminate that string and break shell parsing.
if (process.env.DATACORE_SESSION_OPENED_AT) payload.session_opened_at = process.env.DATACORE_SESSION_OPENED_AT;
if (process.env.DATACORE_TASK_WORKSPACE) payload.workspace = process.env.DATACORE_TASK_WORKSPACE;
// ADR 0022 Phase B: forward the brief_event_id Coordinator resolved
// from warm_start so the bridge can surface it in the worker prompt.
// Absent when warm_start failed or was not invoked, which is fine —
// dispatch is non-blocking on this field.
if (process.env.DATACORE_TASK_BRIEF_EVENT_ID) payload.task_brief_event_id = process.env.DATACORE_TASK_BRIEF_EVENT_ID;
writeFileSync(path, JSON.stringify(payload));
' "$PAYLOAD_FILE"

HTTP_STATUS=$(
  "$CURL_BIN" -sS -o "$RESPONSE_FILE" -w '%{http_code}' \
    -X POST \
    -H "Authorization: Bearer ${DATACORE_WORKER_BRIDGE_TOKEN}" \
    -H "Content-Type: application/json" \
    --data @"$PAYLOAD_FILE" \
    "${DATACORE_WORKER_BRIDGE_URL}/dispatch"
)

if [ "$HTTP_STATUS" != "202" ]; then
  echo "Host worker bridge dispatch failed with HTTP ${HTTP_STATUS}." >&2
  cat "$RESPONSE_FILE" >&2
  exit 1
fi

"$BUN_BIN" -e '
const { readFileSync, writeFileSync } = require("node:fs");
const path = process.argv[1];
const responsePath = process.argv[2];
let context = {};
try {
  const parsedContext = JSON.parse(process.env.DATACORE_TASK_CONTEXT_JSON || "{}");
  if (parsedContext && typeof parsedContext === "object" && !Array.isArray(parsedContext)) context = parsedContext;
} catch {
}
for (const key of [
  "action",
  "attempt",
  "auth_mode",
  "authenticated_agent_id",
  "effective_agent",
  "escalation_reason",
  "executor_id",
  "failure_class",
  "forwarded_agent_id",
  "lease_id",
  "proxy_agent",
  "requested_assigned_to",
  "target_agent",
  "work_id",
  "work_kind",
]) {
  delete context[key];
}
context.assigned_to = process.env.DATACORE_TASK_ASSIGNED_TO || process.env.DATACORE_TARGET_AGENT;
if (!context.review_for && process.env.DATACORE_TASK_REVIEW_FOR) context.review_for = process.env.DATACORE_TASK_REVIEW_FOR;
if (!context.rework_of && process.env.DATACORE_TASK_REWORK_OF) context.rework_of = process.env.DATACORE_TASK_REWORK_OF;
const phase = process.env.DATACORE_TASK_PHASE;
if (phase) context.phase = phase;
const taskType = process.env.DATACORE_TASK_TYPE;
if (taskType) context.task_type = taskType;
try {
  const response = JSON.parse(readFileSync(responsePath, "utf8"));
  if (typeof response.workspace === "string" && response.workspace.trim()) context.launch_workspace = response.workspace;
  if (typeof response.log_path === "string" && response.log_path.trim()) context.host_bridge_log_path = response.log_path;
} catch {
}
writeFileSync(path, JSON.stringify({
  content: `Worker launch accepted by host bridge for ${process.env.DATACORE_TARGET_AGENT}.`,
  context,
  project: process.env.DATACORE_TASK_PROJECT,
  source: process.env.DATACORE_TARGET_AGENT,
  status: "in_progress",
}));
' "$UPDATE_FILE" "$RESPONSE_FILE"

"$BUN_BIN" -e 'const mod = await import(process.env.DATACORE_WORKER_RUNTIME_PACKAGE); process.exit(await mod.updateTaskFromPayloadFileMain(process.argv.slice(1)));' -- \
  --payload-file "$UPDATE_FILE" \
  --task-id "$DATACORE_TASK_ID" \
  --runtime-url "$WORKER_RUNTIME_URL" \
  --runtime-token "$DATACORE_RUNTIME_BEARER_TOKEN" \
  --forwarded-agent "$DATACORE_TARGET_AGENT"

cat "$RESPONSE_FILE"
