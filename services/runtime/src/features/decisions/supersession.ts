/**
 * Decision supersession projection (ADR 0023).
 *
 * Resolves effective vs superseded decision rows at read time from optional
 * context fields `decision_status` and `supersedes_event_id`.
 */

import {
  DECISION_STATUS,
  isDecisionStatus,
  type DecisionStatus,
} from "@datacore/lifecycle-vocabulary";

import type { EventContext } from "../../platform/events/envelope.js";

interface DecisionProjectionInput {
  readonly context?: EventContext;
  readonly eventId: string;
}

function readDeclaredDecisionStatus(
  context: EventContext | undefined,
): DecisionStatus | undefined {
  const raw = context?.decision_status;
  if (typeof raw === "string" && isDecisionStatus(raw)) {
    return raw;
  }

  return undefined;
}

function readSupersedesEventId(
  context: EventContext | undefined,
): string | undefined {
  const raw = context?.supersedes_event_id;
  if (typeof raw !== "string") {
    return undefined;
  }

  const normalized = raw.trim();
  return normalized.length > 0 ? normalized : undefined;
}

export function resolveDecisionStatuses(
  records: readonly DecisionProjectionInput[],
): ReadonlyMap<string, DecisionStatus> {
  const impliedSuperseded = new Set<string>();

  for (const record of records) {
    const targetId = readSupersedesEventId(record.context);
    if (targetId) {
      impliedSuperseded.add(targetId);
    }
  }

  const resolved = new Map<string, DecisionStatus>();

  for (const record of records) {
    const declared = readDeclaredDecisionStatus(record.context);

    if (declared === DECISION_STATUS.superseded) {
      resolved.set(record.eventId, DECISION_STATUS.superseded);
      continue;
    }

    if (impliedSuperseded.has(record.eventId)) {
      resolved.set(record.eventId, DECISION_STATUS.superseded);
      continue;
    }

    if (declared) {
      resolved.set(record.eventId, declared);
      continue;
    }

    resolved.set(record.eventId, DECISION_STATUS.effective);
  }

  return resolved;
}

export function resolveDecisionStatus(
  records: readonly DecisionProjectionInput[],
  eventId: string,
): DecisionStatus {
  return resolveDecisionStatuses(records).get(eventId) ?? DECISION_STATUS.effective;
}

export function filterNonSupersededDecisions<T extends DecisionProjectionInput>(
  records: readonly T[],
): readonly T[] {
  const statuses = resolveDecisionStatuses(records);
  return records.filter(
    (record) => statuses.get(record.eventId) !== DECISION_STATUS.superseded,
  );
}

export function partitionDecisions<T extends DecisionProjectionInput>(
  records: readonly T[],
): {
  readonly effective: readonly T[];
  readonly superseded: readonly T[];
} {
  const statuses = resolveDecisionStatuses(records);
  const effective: T[] = [];
  const superseded: T[] = [];

  for (const record of records) {
    if (statuses.get(record.eventId) === DECISION_STATUS.superseded) {
      superseded.push(record);
    } else {
      effective.push(record);
    }
  }

  return { effective, superseded };
}

export function toDecisionProjectionInput(
  eventId: string,
  context: EventContext | undefined,
): DecisionProjectionInput {
  return { context, eventId };
}
