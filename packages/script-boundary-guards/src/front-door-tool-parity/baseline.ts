import {
  MCP_TOOL_CLOSE_HANDOFF_OF,
  MCP_TOOL_CLOSE_PLANNING_LEDGER,
  MCP_TOOL_CREATE_PLANNING_LEDGER,
  MCP_TOOL_CREATE_TASK_FROM_PLANNING_LEDGER,
  MCP_TOOL_EXPLAIN_TASK_BLOCKERS,
  MCP_TOOL_FRONT_DOOR_BRIEFING,
  MCP_TOOL_FRONT_DOOR_HEALTH_OF,
  MCP_TOOL_FRONT_DOOR_NEXT_ACTION_OF,
  MCP_TOOL_GET_PLANNING_LEDGERS,
  MCP_TOOL_GET_QUESTIONS,
  MCP_TOOL_GET_TASK_TEAM_STATE,
  MCP_TOOL_GET_TASKS,
  MCP_TOOL_GET_WORKERS,
  MCP_TOOL_LINK_PLANNING_LEDGER,
  MCP_TOOL_LOG_EVENT,
  MCP_TOOL_PREPARE_CLOSE_TRANSITION,
  MCP_TOOL_PREPARE_EXECUTION_TRANSITION,
  MCP_TOOL_PREPARE_REVIEW_FLOW,
  MCP_TOOL_PROJECT_NEXT_WORK_SET,
  MCP_TOOL_PROJECT_STAFFING_DASHBOARD,
  MCP_TOOL_PROJECT_WORKFLOW_QUEUE,
  MCP_TOOL_REQUEST_TASK_ACTION,
  MCP_TOOL_RESUME_REWORK_FLOW,
  MCP_TOOL_REVISE_PLANNING_LEDGER,
  MCP_TOOL_SEARCH,
  MCP_TOOL_SHAPE_TASK_FOR_EXECUTION,
  MCP_TOOL_START_LIFECYCLE_WORK,
  MCP_TOOL_WAKE_WORKER,
  MCP_TOOL_WARM_START,
} from "@datacore/runtime-contracts/runtime-mcp";

/**
 * Front-door MCP tool-bundle parity ratchet.
 *
 * Not one of the ADR 0025 deployment plan's numbered gates (G1-G7 are all
 * already assigned: G1 endpoint literals, G2 hosted-target readiness, G3
 * pricing table, G4 Foundry model probe, G5 spend band, G6 live-database
 * read surface, G7 append latency). This is a standalone static-analysis
 * ratchet living beside G1/G2 in this package; it is deliberately not
 * wired into any product-health lane (an env-gated lane skips silently,
 * which is how the underlying break went unnoticed for 78 days).
 *
 * ## What this guards against
 *
 * `services/runtime/src/platform/contracts/mcp-tools.ts` gates `tools/call` and
 * `tools/list` by MCP tool bundle, resolved from the caller's agent id. A
 * front-door identity (matched by `targetAgentContains` in
 * `packages/runtime-contracts/src/role-skills.ts`) is granted exactly the
 * `front_door` bundle -- nothing else. `proofs/front-door/run.sh` mints exactly
 * such an identity and then calls three tools the bundle has never granted:
 * `start_task`, `update_task`, `record_review_verdict`. Every one of those calls
 * fails with a 403 the moment it actually runs against current Runtime, in both
 * `--target local` and `--target hosted`.
 *
 * This is not a regression in the bundle table. `MCP_TOOL_BUNDLE_TABLE` was
 * introduced by commit 82f1859 (2026-05-26); `start_task` has never appeared in
 * the `front_door` bundle. The proof and the product simply moved apart, and
 * because `proofs/front-door` runs in no CI workflow, nothing caught it.
 *
 * ## Why a call-site ratchet and not a tool-name ratchet
 *
 * The offending set is calls, not tool names: `run.sh` invokes `start_task`
 * seven times, `update_task` eight times, and `record_review_verdict` twice,
 * each with its own request id. Recording only the three tool names would let
 * a fresh ungranted call slip in unnoticed as long as it reused an
 * already-baselined name. Keying by `<request-id>:<tool-name>` catches that
 * and reads directly against the request ids already visible in `run.sh`.
 *
 * ## Why the granted set is a hand-curated snapshot, not a live import
 *
 * `MCP_TOOL_BUNDLE_TABLE` itself lives in `services/runtime`, which
 * `packages/` must not depend on (packages -> services is backwards). The
 * individual tool-name constants below are imported from the shared
 * `@datacore/runtime-contracts/runtime-mcp` package, so a renamed or removed
 * tool fails this file at compile time. Bundle *membership* -- which of those
 * constants belong to `front_door` -- is a snapshot of
 * `MCP_TOOL_BUNDLE.frontDoor` in `services/runtime/src/platform/contracts/mcp-tools.ts`,
 * captured 2026-08-12 and cross-checked against a live `tools/list` response
 * from a running Runtime instance in the same session. If that table changes,
 * re-copy it here; the parity test does not detect that kind of drift on its
 * own, the same accepted limitation as G1's loopback-literal baseline.
 */
export const FRONT_DOOR_BUNDLE_TOOL_NAMES: readonly string[] = [
  MCP_TOOL_CLOSE_HANDOFF_OF,
  MCP_TOOL_CLOSE_PLANNING_LEDGER,
  MCP_TOOL_CREATE_PLANNING_LEDGER,
  MCP_TOOL_CREATE_TASK_FROM_PLANNING_LEDGER,
  MCP_TOOL_EXPLAIN_TASK_BLOCKERS,
  MCP_TOOL_FRONT_DOOR_BRIEFING,
  MCP_TOOL_FRONT_DOOR_HEALTH_OF,
  MCP_TOOL_FRONT_DOOR_NEXT_ACTION_OF,
  MCP_TOOL_GET_PLANNING_LEDGERS,
  MCP_TOOL_GET_QUESTIONS,
  MCP_TOOL_GET_TASK_TEAM_STATE,
  MCP_TOOL_GET_TASKS,
  MCP_TOOL_GET_WORKERS,
  MCP_TOOL_LINK_PLANNING_LEDGER,
  MCP_TOOL_LOG_EVENT,
  MCP_TOOL_PREPARE_CLOSE_TRANSITION,
  MCP_TOOL_PREPARE_EXECUTION_TRANSITION,
  MCP_TOOL_PREPARE_REVIEW_FLOW,
  MCP_TOOL_PROJECT_NEXT_WORK_SET,
  MCP_TOOL_PROJECT_STAFFING_DASHBOARD,
  MCP_TOOL_PROJECT_WORKFLOW_QUEUE,
  MCP_TOOL_REQUEST_TASK_ACTION,
  MCP_TOOL_RESUME_REWORK_FLOW,
  MCP_TOOL_REVISE_PLANNING_LEDGER,
  MCP_TOOL_SEARCH,
  MCP_TOOL_SHAPE_TASK_FOR_EXECUTION,
  MCP_TOOL_START_LIFECYCLE_WORK,
  MCP_TOOL_WAKE_WORKER,
  MCP_TOOL_WARM_START,
];

/**
 * `<request-id>:<tool-name>` for every `mcp_tool_call` in
 * `proofs/front-door/run.sh` whose tool name is absent from
 * `FRONT_DOOR_BUNDLE_TOOL_NAMES`. Measured by running the scanner in
 * `./index.ts` against the file, not hand-counted -- 17 sites (`start_task`
 * x7, `update_task` x8, `record_review_verdict` x2), not the 29 first
 * guessed before measuring (that number was the *bundle's* tool count,
 * coincidentally also 29, conflated with the call-site count in an earlier,
 * unmeasured pass of this same finding).
 *
 * A stale entry (id present here but no longer ungranted in `run.sh`) fails
 * the test, exactly as in G1: remove it as call sites migrate to the
 * composed lifecycle tools. A new entry outside this list fails as a
 * regression: no ungranted call may be added.
 */
export const FRONT_DOOR_UNGRANTED_CALL_SITE_BASELINE: readonly string[] = [
  "3:start_task",
  "6:update_task",
  "7:start_task",
  "10:start_task",
  "12:update_task",
  "13:start_task",
  "15:update_task",
  "16:start_task",
  "17:record_review_verdict",
  "19:update_task",
  "20:update_task",
  "21:start_task",
  "22:update_task",
  "23:start_task",
  "24:record_review_verdict",
  "25:update_task",
  "27:update_task",
];
