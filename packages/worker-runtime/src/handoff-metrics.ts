import type { OrchestratorMetricsSnapshot } from "./handoff-types.ts";

/** JSON health payload for bridge /health orchestrator sub-object (P2-1). */
export function orchestratorHealthPayload(
  snapshot: OrchestratorMetricsSnapshot,
): Record<string, unknown> {
  return {
    running: snapshot.running,
    last_jsonl_read_ts: snapshot.lastJsonlReadTs,
    last_trigger_ts: snapshot.lastTriggerTs,
    sessions_tracked: snapshot.sessionsTracked,
  };
}

/**
 * P1-6 (product-readiness 2026-06-09): Prometheus text exposition
 * format for an OrchestratorMetricsSnapshot. Pure function so it
 * tests in isolation without spinning up an HTTP server.
 *
 * Naming follows Prometheus conventions:
 *   - counters end in `_total`
 *   - gauges have no suffix
 *   - HELP and TYPE comments above each metric
 *   - label values are double-quoted and shell-safe
 *
 * Per-session metrics (`datacore_orchestrator_session_tokens`)
 * carry a `worker_session_id` label and a `triggered="true|false"`
 * label so operators can plot active-but-untriggered vs
 * already-triggered sessions side-by-side.
 *
 * Exported for unit tests + future use by an alternative HTTP
 * surface (e.g. an OpenMetrics exporter sidecar).
 */

export function formatPrometheusMetrics(snapshot: OrchestratorMetricsSnapshot): string {
  const lines: string[] = [];
  lines.push("# HELP datacore_orchestrator_handoffs_triggered_total Cumulative count of handoffs the orchestrator has triggered since startup (= size of the persisted triggered set per P0-9).");
  lines.push("# TYPE datacore_orchestrator_handoffs_triggered_total counter");
  lines.push(`datacore_orchestrator_handoffs_triggered_total ${snapshot.handoffsTriggered}`);
  lines.push("# HELP datacore_orchestrator_sessions_tracked Count of distinct worker_session_id values the orchestrator has seen since startup (whether triggered or not).");
  lines.push("# TYPE datacore_orchestrator_sessions_tracked gauge");
  lines.push(`datacore_orchestrator_sessions_tracked ${snapshot.sessionsTracked}`);
  lines.push("# HELP datacore_orchestrator_threshold_tokens Configured token threshold from HandoffConfig.thresholdTokens. Sessions whose cumulative tokens reach this value fire a handoff.");
  lines.push("# TYPE datacore_orchestrator_threshold_tokens gauge");
  lines.push(`datacore_orchestrator_threshold_tokens ${snapshot.thresholdTokens}`);
  lines.push("# HELP datacore_orchestrator_session_tokens Per-session cumulative tokens. triggered=\"true\" sessions have already fired their handoff; triggered=\"false\" sessions are still being accumulated.");
  lines.push("# TYPE datacore_orchestrator_session_tokens gauge");
  // Sort session ids for stable output (helps caching + diff-friendly).
  const sorted = Array.from(snapshot.sessionTokens.keys()).sort();
  for (const sid of sorted) {
    const tokens = snapshot.sessionTokens.get(sid)!;
    const trig = snapshot.triggeredSessionIds.has(sid) ? "true" : "false";
    // Escape backslash and double-quote in label values per the
    // Prometheus exposition format. Tab, CR, LF are not legal in a
    // worker_session_id (sids are generated as `ws-<safeAgent>-<ts>-<hex>`
    // per P0-2) so we only have to handle these two.
    const safeSid = sid.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    lines.push(
      `datacore_orchestrator_session_tokens{worker_session_id="${safeSid}",triggered="${trig}"} ${tokens}`,
    );
  }
  lines.push(""); // Trailing newline per Prometheus convention.
  return lines.join("\n");
}
