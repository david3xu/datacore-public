import { prettyJson } from "@datacore/workspace-tooling/json";
import {
  GLYPH_BLOCK,
  GLYPH_OK,
  GLYPH_WARN,
  LIFECYCLE_BLOCKER_CATEGORY_LABEL_WIDTH,
  LIVENESS_STATE_HEARTBEAT_LIVE,
  LIVENESS_STATE_LABEL_WIDTH,
  LIVENESS_STATES_ALL,
  PREFLIGHT_STATUS_OK,
  type StatusReport,
} from './contracts';

// -----------------------------------------------------------------------------
// Rendering.
// -----------------------------------------------------------------------------

function pickGlyph(notes: readonly string[]): string {
  return notes.length > 0 ? GLYPH_WARN : GLYPH_OK;
}

export function renderText(report: StatusReport): string {
  const lines: string[] = [];
  const { workers, tasks, ledgers, bridge } = report;

  lines.push(`Project: ${report.project}`);
  lines.push("");

  if (workers.hasAuthoritativeLiveness) {
    const liveByEnum = workers.livenessStateCounts[LIVENESS_STATE_HEARTBEAT_LIVE];
    lines.push(
      `${pickGlyph(workers.notes)}${workers.label}  ${workers.registeredCount} registered, ${liveByEnum} heartbeat_live`,
    );
    for (const state of LIVENESS_STATES_ALL) {
      const count = workers.livenessStateCounts[state];
      if (count === 0 && state !== LIVENESS_STATE_HEARTBEAT_LIVE) continue;
      lines.push(`     ${state.padEnd(LIVENESS_STATE_LABEL_WIDTH)} ${count}`);
    }
  } else {
    lines.push(
      `${pickGlyph(workers.notes)}${workers.label}  ${workers.registeredCount} registered, ${workers.heartbeatLiveCount} live by heartbeat (briefing reports ${workers.briefingLiveCount})`,
    );
  }
  for (const note of workers.notes) lines.push(`     ${GLYPH_WARN}${note}`);
  for (const row of workers.workers) {
    const heartbeat = row.heartbeatLive
      ? `live ${row.heartbeatAgeSeconds ?? "?"}s ago`
      : row.heartbeatAgeSeconds === null
      ? "no heartbeat"
      : `stale ${row.heartbeatAgeSeconds}s`;
    const stateTag = row.livenessState ? `liveness=${row.livenessState}  ` : "";
    const reasonTag = row.livenessReason ? `  reason="${row.livenessReason}"` : "";
    lines.push(`     ${row.agent_id}  cli=${row.cli ?? "?"}  ${stateTag}${heartbeat}${reasonTag}`);
  }
  lines.push("");

  lines.push(
    `${pickGlyph(tasks.notes)}${tasks.label}  ${tasks.activeCount} active  (${tasks.executorProfileCount} executor profile(s) loaded)`,
  );
  for (const note of tasks.notes) lines.push(`     ${GLYPH_WARN}${note}`);
  for (const row of tasks.tasks) {
    const glyph = row.resolvable ? GLYPH_OK : GLYPH_BLOCK;
    const meta = [row.phase, row.status, row.assigned_to].filter(Boolean).join("/");
    lines.push(`     ${glyph}${row.task_id}  ${meta}`);
    lines.push(`         ${row.resolutionHint}`);
    if (row.dispatch_preflight) {
      const pf = row.dispatch_preflight;
      const tag = `dispatch_preflight=${pf.status}`;
      if (pf.status === PREFLIGHT_STATUS_OK) {
        // Quiet — only render when something is interesting.
      } else {
        lines.push(`         ${tag}${pf.reason ? `  reason="${pf.reason}"` : ""}`);
        if (pf.remediation) {
          lines.push(`           remediation: ${pf.remediation}`);
        }
      }
    }
    for (const blocker of row.lifecycleBlockers) {
      const tag = blocker.category.padEnd(LIFECYCLE_BLOCKER_CATEGORY_LABEL_WIDTH);
      lines.push(`         [${tag}] ${blocker.reason}`);
      if (blocker.missing_evidence && blocker.missing_evidence.length > 0) {
        lines.push(`           missing_evidence: ${blocker.missing_evidence.join(", ")}`);
      }
      if (blocker.related_task_id) {
        lines.push(`           related_task_id: ${blocker.related_task_id}`);
      }
      if (blocker.escalation_reason) {
        lines.push(`           escalation_reason: ${blocker.escalation_reason}`);
      }
    }
  }
  lines.push("");

  const { implementationPipeline } = report;
  lines.push(
    `${pickGlyph(implementationPipeline.notes)}${implementationPipeline.label}  ${implementationPipeline.totalCount} implementation task(s)`,
  );
  for (const note of implementationPipeline.notes) lines.push(`     ${GLYPH_WARN}${note}`);
  for (const column of implementationPipeline.columns) {
    if (column.entries.length === 0) continue;
    lines.push(`     ${column.stage}: ${column.entries.length}`);
    for (const entry of column.entries) {
      const meta = [entry.phase, entry.status, entry.assigned_to].filter(Boolean).join("/");
      lines.push(`       ${entry.task_id}  ${meta}`);
    }
  }
  lines.push("");

  lines.push(
    `${pickGlyph(ledgers.notes)}${ledgers.label}  ${ledgers.totalCount} total, ${ledgers.openCount} with open items`,
  );
  for (const row of ledgers.ledgers) {
    lines.push(
      `     ${row.ledger_id}  status=${row.status ?? "?"}  items=${row.itemCount} open=${row.openItemCount}`,
    );
  }
  lines.push("");

  lines.push(`${pickGlyph(bridge.notes)}${bridge.label}  ${bridge.bridges.length} MCP bridge process(es)`);
  for (const note of bridge.notes) lines.push(`     ${GLYPH_WARN}${note}`);
  for (const proc of bridge.bridges) {
    const stale = bridge.staleBridges.find((entry) => entry.pid === proc.pid);
    const tag = stale ? ` [stale ${stale.skewSeconds}s behind runtime restart]` : "";
    lines.push(`     pid=${proc.pid}  started=${proc.lstart}${tag}`);
  }
  lines.push(
    `     runtime container ${bridge.runtimeContainer.name}  status=${bridge.runtimeContainer.status}`,
  );

  return lines.join("\n");
}

export function renderJson(report: StatusReport): string {
  return prettyJson(report);
}
