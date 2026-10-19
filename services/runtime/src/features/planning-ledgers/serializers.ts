import type { PlanningLedgerView } from "./projection.js";

interface PlanningLedgersResponse {
  readonly count: number;
  readonly ledgers: readonly PlanningLedgerView[];
  readonly project: string;
}

function toApiItem(item: PlanningLedgerView["items"][number]): Record<string, unknown> {
  return {
    blocker: item.blocker ?? null,
    item_id: item.itemId,
    linked_decision_refs: item.linkedDecisionRefs,
    linked_event_ids: item.linkedEventIds,
    linked_task_ids: item.linkedTaskIds,
    revision: item.revision,
    status: item.status,
    summary: item.summary,
    updated_at: item.updatedAt,
  };
}

export function toApiPlanningLedger(
  ledger: PlanningLedgerView,
): Record<string, unknown> {
  return {
    assumptions: ledger.assumptions,
    blockers: ledger.blockers.map((blocker) => ({
      blocker: blocker.blocker ?? null,
      item_id: blocker.itemId,
      revision: blocker.revision,
      summary: blocker.summary,
    })),
    constraints: ledger.constraints,
    created_at: ledger.createdAt ?? null,
    created_by: ledger.createdBy ?? null,
    current_revision: ledger.currentRevision,
    goal: ledger.goal ?? null,
    items: ledger.items.map(toApiItem),
    ledger_id: ledger.ledgerId,
    linked_artifacts: {
      decisions: ledger.linkedArtifacts.decisions,
      evidence_events: ledger.linkedArtifacts.evidenceEvents,
      front_door_sessions: ledger.linkedArtifacts.frontDoorSessions,
      lessons: ledger.linkedArtifacts.lessons,
      review_verdicts: ledger.linkedArtifacts.reviewVerdicts,
      rework_tasks: ledger.linkedArtifacts.reworkTasks,
      tasks: ledger.linkedArtifacts.tasks,
      worker_sessions: ledger.linkedArtifacts.workerSessions,
    },
    linked_task_ids: ledger.linkedTaskIds,
    links: ledger.links.map((link) => ({
      event_id: link.eventId,
      item_id: link.itemId,
      link_type: link.linkType,
      revision: link.revision,
      target_id: link.targetId,
      timestamp: link.timestamp,
    })),
    open_items: ledger.openItems.map(toApiItem),
    project: ledger.project,
    revisions: ledger.revisions.map((revision) => ({
      content: revision.content,
      event_id: revision.eventId,
      event_type: revision.eventType,
      ledger_status: revision.ledgerStatus ?? null,
      rationale: revision.rationale ?? null,
      revision: revision.revision,
      source: revision.source,
      timestamp: revision.timestamp,
    })),
    status: ledger.status,
    updated_at: ledger.updatedAt,
    updated_by: ledger.updatedBy,
  };
}

export function toApiPlanningLedgersResponse(
  result: PlanningLedgersResponse,
): Record<string, unknown> {
  return {
    count: result.count,
    ledgers: result.ledgers.map(toApiPlanningLedger),
    project: result.project,
  };
}
