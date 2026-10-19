import type { JsonObject } from "@datacore/runtime-contracts/json";
import { asArray, asObject, asString } from "../shared/mcp.ts";
import type { ClosedLedgerExpectation } from "./types";

export function eventId(content: JsonObject, label: string): string {
  return asString(content.event_id, `${label}.event_id`);
}

export function nestedEventId(content: JsonObject, key: string): string {
  return eventId(asObject(content[key], key), key);
}

export function assertTeamStateReady(content: JsonObject, assignedTo: string | undefined): void {
  const teamState = asObject(content.task_team_state, "task_team_state");
  const wake = asObject(teamState.wake_readiness, "task_team_state.wake_readiness");
  if (wake.state === "no_eligible_worker") {
    throw new Error(`Expected routable task, got no_eligible_worker: ${JSON.stringify(wake)}`);
  }
  if (!assignedTo) return;
  const eligible = asArray(teamState.eligible_workers, "task_team_state.eligible_workers");
  if (!eligible.some((worker) => asObject(worker, "eligible worker").agent_id === assignedTo)) {
    throw new Error(`Expected ${assignedTo} in eligible workers.`);
  }
}

export function assertClosedLedger(content: JsonObject, expected: ClosedLedgerExpectation): void {
  const ledgers = asArray(content.ledgers, "ledgers");
  if (ledgers.length !== 1) throw new Error(`Expected one ledger, got ${ledgers.length}.`);
  const ledger = asObject(ledgers[0], "ledger");
  if (ledger.ledger_id !== expected.ledgerId) throw new Error("Ledger id mismatch.");
  if (ledger.status !== "closed") throw new Error(`Expected closed ledger, got ${String(ledger.status)}.`);
  const linkedTaskIds = asArray(ledger.linked_task_ids, "ledger.linked_task_ids");
  for (const taskId of [expected.implementationTaskId, expected.reviewTaskId]) {
    if (!linkedTaskIds.includes(taskId)) throw new Error(`Missing linked task ${taskId}.`);
  }
  const linkedArtifacts = asObject(ledger.linked_artifacts, "ledger.linked_artifacts");
  const evidenceEvents = asArray(linkedArtifacts.evidence_events, "linked_artifacts.evidence_events");
  const reviewVerdicts = asArray(linkedArtifacts.review_verdicts, "linked_artifacts.review_verdicts");
  const lessons = asArray(linkedArtifacts.lessons, "linked_artifacts.lessons");
  if (!evidenceEvents.includes(expected.evidenceEventId)) throw new Error("Missing linked evidence event.");
  if (!reviewVerdicts.includes(expected.reviewEventId)) throw new Error("Missing linked review verdict.");
  if (!lessons.includes(expected.lessonEventId)) throw new Error("Missing linked lesson.");
}
