import {
  isPlanningLedgerEventType,
  isPlanningLedgerItemStatus,
  isPlanningLedgerLinkType,
  readOptionalString,
  type PlanningLedgerItemStatus,
  type PlanningLedgerLinkType,
  type PlanningLedgerStatus,
} from "@datacore/lifecycle-vocabulary";
import { isJsonObject } from "@datacore/runtime-contracts/json";

import { ConfigurationError } from "../../platform/errors/index.js";
import type { EventContext, StoredEvent } from "../../platform/events/envelope.js";
import {
  addItemSnapshotLinks,
  addLink,
  updateItemLinks,
  type PlanningLedgerLinkView,
  type PlanningLedgerLinkedArtifactsView,
} from "./projection-links.js";
import {
  buildProjectedLedgerView,
  type MutableLedgerItem,
  type PlanningLedgerBlockerView,
  type PlanningLedgerItemView,
  type PlanningLedgerRevisionView,
} from "./projection-view.js";
import {
  readLedgerStatus,
  readRequiredString,
  readRevision,
  readStringArray,
} from "./context-readers.js";

export interface PlanningLedgerView {
  readonly assumptions: readonly string[];
  readonly blockers: readonly PlanningLedgerBlockerView[];
  readonly constraints: readonly string[];
  readonly createdAt?: string;
  readonly createdBy?: string;
  readonly currentRevision: number;
  readonly goal?: string;
  readonly items: readonly PlanningLedgerItemView[];
  readonly ledgerId: string;
  readonly linkedArtifacts: PlanningLedgerLinkedArtifactsView;
  readonly linkedTaskIds: readonly string[];
  readonly links: readonly PlanningLedgerLinkView[];
  readonly openItems: readonly PlanningLedgerItemView[];
  readonly project: string;
  readonly revisions: readonly PlanningLedgerRevisionView[];
  readonly status: PlanningLedgerStatus;
  readonly updatedAt: string;
  readonly updatedBy: string;
}


function readItemStatus(value: unknown): PlanningLedgerItemStatus {
  const normalized = readRequiredString(value, "context.items[].status");
  if (!isPlanningLedgerItemStatus(normalized)) {
    throw new ConfigurationError('Field "context.items[].status" is not supported.', 422, {
      field: "context.items[].status",
    });
  }

  return normalized;
}

function readLinkType(value: unknown): PlanningLedgerLinkType {
  const normalized = readRequiredString(value, "context.link.link_type");
  if (!isPlanningLedgerLinkType(normalized)) {
    throw new ConfigurationError('Field "context.link.link_type" is not supported.', 422, {
      field: "context.link.link_type",
    });
  }

  return normalized;
}

function readEventRevision(event: StoredEvent): number {
  return readRevision(event.context?.revision);
}

export function compareEventsOldestFirst(left: StoredEvent, right: StoredEvent): number {
  const leftRevision = readEventRevision(left);
  const rightRevision = readEventRevision(right);
  if (leftRevision !== rightRevision) {
    return leftRevision - rightRevision;
  }

  const byTimestamp = left.timestamp.localeCompare(right.timestamp);
  return byTimestamp !== 0 ? byTimestamp : left.eventId.localeCompare(right.eventId);
}

export function compareLedgersNewestFirst(
  left: PlanningLedgerView,
  right: PlanningLedgerView,
): number {
  const byTimestamp = right.updatedAt.localeCompare(left.updatedAt);
  return byTimestamp !== 0 ? byTimestamp : right.ledgerId.localeCompare(left.ledgerId);
}

export function readLedgerId(event: StoredEvent): string | undefined {
  return readOptionalString(event.context?.ledger_id);
}

function contextItems(context: EventContext): readonly Record<string, unknown>[] {
  if (!Array.isArray(context.items)) {
    return [];
  }

  return context.items.filter(isJsonObject);
}

export function projectLedgerEvents(events: readonly StoredEvent[]): PlanningLedgerView {
  const sortedEvents = [...events].sort(compareEventsOldestFirst);
  const firstEvent = sortedEvents[0];
  if (!firstEvent) {
    throw new ConfigurationError("Cannot project a ledger without events.", 422);
  }

  const ledgerId = readRequiredString(firstEvent.context?.ledger_id, "context.ledger_id");
  const items = new Map<string, MutableLedgerItem>();
  const revisions: PlanningLedgerRevisionView[] = [];
  const links: PlanningLedgerLinkView[] = [];
  const seenLinks = new Set<string>();
  let assumptions: readonly string[] = [];
  let constraints: readonly string[] = [];
  let createdAt: string | undefined;
  let createdBy: string | undefined;
  let currentRevision = 0;
  let goal: string | undefined;
  let status: PlanningLedgerStatus = "open";
  let updatedAt = firstEvent.timestamp;
  let updatedBy = firstEvent.source;

  for (const event of sortedEvents) {
    if (!isPlanningLedgerEventType(event.type)) {
      continue;
    }

    const context = event.context ?? {};
    const eventLedgerId = readRequiredString(context.ledger_id, "context.ledger_id");
    if (eventLedgerId !== ledgerId) {
      throw new ConfigurationError("Ledger projection received mixed ledger ids.", 422, {
        ledger_id: ledgerId,
        event_ledger_id: eventLedgerId,
      });
    }

    const revision = readRevision(context.revision);
    currentRevision = Math.max(currentRevision, revision);
    updatedAt = event.timestamp;
    updatedBy = event.source;

    const eventStatus = readLedgerStatus(context.ledger_status);
    if (eventStatus) {
      status = eventStatus;
    }

    const eventGoal = readOptionalString(context.goal);
    if (eventGoal) {
      goal = eventGoal;
    }

    const eventAssumptions = readStringArray(context.assumptions);
    if (eventAssumptions) {
      assumptions = eventAssumptions;
    }

    const eventConstraints = readStringArray(context.constraints);
    if (eventConstraints) {
      constraints = eventConstraints;
    }

    if (event.type === "ledger_create") {
      createdAt ??= event.timestamp;
      createdBy ??= event.source;
    }

    revisions.push({
      content: event.content,
      eventId: event.eventId,
      eventType: event.type,
      ledgerStatus: eventStatus,
      rationale: readOptionalString(context.rationale),
      revision,
      source: event.source,
      timestamp: event.timestamp,
    });

    for (const rawItem of contextItems(context)) {
      const itemId = readRequiredString(rawItem.item_id, "context.items[].item_id");
      const item: MutableLedgerItem = {
        blocker: readOptionalString(rawItem.blocker),
        itemId,
        linkedDecisionRefs: new Set(readStringArray(rawItem.linked_decision_refs) ?? []),
        linkedEventIds: new Set(readStringArray(rawItem.linked_event_ids) ?? []),
        linkedTaskIds: new Set(readStringArray(rawItem.linked_task_ids) ?? []),
        revision,
        status: readItemStatus(rawItem.status),
        summary: readRequiredString(rawItem.summary, "context.items[].summary"),
        updatedAt: event.timestamp,
      };
      const previous = items.get(itemId);
      if (previous) {
        for (const taskId of previous.linkedTaskIds) item.linkedTaskIds.add(taskId);
        for (const decisionRef of previous.linkedDecisionRefs) {
          item.linkedDecisionRefs.add(decisionRef);
        }
        for (const eventId of previous.linkedEventIds) item.linkedEventIds.add(eventId);
      }
      items.set(itemId, item);

      addItemSnapshotLinks(links, seenLinks, {
        eventId: event.eventId,
        itemId,
        linkedDecisionRefs: item.linkedDecisionRefs,
        linkedEventIds: item.linkedEventIds,
        linkedTaskIds: item.linkedTaskIds,
        revision,
        timestamp: event.timestamp,
      });
    }

    if (
      typeof context.link === "object" &&
      context.link !== null &&
      !Array.isArray(context.link)
    ) {
      const linkContext = context.link as Record<string, unknown>;
      const itemId = readRequiredString(linkContext.item_id, "context.link.item_id");
      const linkType = readLinkType(linkContext.link_type);
      const targetId = readRequiredString(linkContext.target_id, "context.link.target_id");
      addLink(links, seenLinks, {
        eventId: event.eventId,
        itemId,
        linkType,
        revision,
        targetId,
        timestamp: event.timestamp,
      });
      updateItemLinks(items.get(itemId), linkType, targetId);
    }
  }

  return buildProjectedLedgerView({
    assumptions,
    constraints,
    createdAt,
    createdBy,
    currentRevision,
    goal,
    items,
    ledgerId,
    links,
    project: firstEvent.project,
    revisions,
    status,
    updatedAt,
    updatedBy,
  });
}
