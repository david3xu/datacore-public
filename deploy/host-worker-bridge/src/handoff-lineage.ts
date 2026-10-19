// P1-4 (product-readiness 2026-06-09): handoff lineage / cascading.
//
// When the auto-handoff orchestrator fires for a worker session and
// the bridge's redispatchWithHandoff spawns a successor, this module
// records the parent → child relationship in an append-only JSONL
// file. Operators query the file to reconstruct the chain of
// handoffs leading up to a terminal session ("how did we end up at
// ws-foo-NEW? — it inherited from ws-foo-MIDDLE which inherited from
// ws-foo-OLD").
//
// Design notes:
//
// - Append-only file: no rotation, no rewrite, no expiry. The
//   lineage chain is small (one record per handoff fire, not per
//   token) so size is bounded by handoff cadence × uptime. Long-term
//   archival is an operator concern; the bridge writes
//   indefinitely.
//
// - Same JSONL flavor as llm-usage.jsonl: one JSON object per line,
//   newline-terminated, no trailing comma. Operators can use the
//   same jq/grep tooling on either file.
//
// - DATACORE_LINEAGE_LOG_PATH is read by the bridge — when unset,
//   lineage is not recorded (graceful skip, matches the orchestrator
//   opt-in semantics from P0-1). Required for the lineage chain
//   to be reconstructible across bridge restarts.
//
// - The in-memory parent linkage on WorkerRegistryEntry gives the
//   /metrics endpoint a fast lookup for currently-running sessions
//   without re-reading the file. The file is the durable source of
//   truth; the registry is the live view.

import { appendFileSync } from "node:fs";

/**
 * One row in the lineage log. Written by the bridge whenever
 * redispatchWithHandoff successfully spawns a successor worker.
 * Field naming mirrors the llm-usage.jsonl shape (snake_case,
 * nullable strings) so operators reading both files don't have to
 * context-switch.
 */
export interface LineageRecord {
  /** ISO 8601 timestamp of the redispatch (not of the crossing record). */
  readonly ts: string;
  /** Worker session id of the successor (the new spawn). */
  readonly child_session_id: string;
  /** Worker session id of the predecessor (the dying spawn). */
  readonly parent_session_id: string;
  /**
   * Best-effort link to the cost JSONL record that caused the
   * crossing. Null when not available (e.g. an out-of-band
   * redispatch triggered by something other than threshold).
   */
  readonly crossing_request_id: string | null;
  /** Task id the chain belongs to (same for parent and child). */
  readonly task_id: string;
  /** Agent identity (e.g. "codex@azure-gpt-5.4"). Same for parent and child. */
  readonly agent_id: string;
}

/**
 * Append-only writer for the lineage log. No buffering, no fsync
 * coalescing — the call site fires once per handoff which is rare
 * (orders of magnitude less frequent than per-token JSONL writes),
 * so synchronous + small is the right shape.
 *
 * Returns true if the record was written, false if path is null
 * (opt-in-disabled). Throws on filesystem errors so misconfigured
 * paths surface immediately rather than silently dropping lineage
 * across restarts.
 */
export function appendLineageRecord(
  path: string | null,
  record: LineageRecord,
): boolean {
  if (path === null || path.trim().length === 0) return false;
  appendFileSync(path, `${JSON.stringify(record)}\n`, "utf8");
  return true;
}

/**
 * Walk a parent-link map to compute the depth of a session in its
 * lineage chain. Root sessions (no parent) have depth=0; first
 * handoff successor has depth=1; second successor has depth=2; etc.
 *
 * Defensive: cycles return a sentinel (-1) rather than looping
 * forever. Cycles shouldn't be possible (each new sid is unique per
 * P0-2 generator) but the defensive branch protects against
 * mis-restored registry state.
 *
 * Exported for unit tests + the /metrics endpoint.
 */
export function lineageDepth(
  workerSessionId: string,
  parentLookup: (sid: string) => string | null,
): number {
  const visited = new Set<string>();
  let cursor: string | null = workerSessionId;
  let depth = 0;
  while (cursor !== null) {
    if (visited.has(cursor)) return -1; // Cycle detected.
    visited.add(cursor);
    const parent = parentLookup(cursor);
    if (parent === null) return depth;
    depth += 1;
    cursor = parent;
  }
  return depth;
}
