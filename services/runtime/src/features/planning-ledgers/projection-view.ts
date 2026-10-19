import {
  type PlanningLedgerEventType,
  type PlanningLedgerItemStatus,
  type PlanningLedgerStatus,
} from "@datacore/lifecycle-vocabulary";

import {
  categorizeLink,
  createLinkedArtifactSets,
  toLinkedArtifactsView,
  type PlanningLedgerLinkView,
  type PlanningLedgerLinkedArtifactsView,
} from "./projection-links.js";

export interface MutableLedgerItem {
  blocker?: string;
  itemId: string;
  linkedDecisionRefs: Set<string>;
  linkedEventIds: Set<string>;
  linkedTaskIds: Set<string>;
  revision: number;
  status: PlanningLedgerItemStatus;
  summary: string;
  updatedAt: string;
}

export interface PlanningLedgerRevisionView {
  readonly content: string;
  readonly eventId: string;
  readonly eventType: PlanningLedgerEventType;
  readonly ledgerStatus?: PlanningLedgerStatus;
  readonly rationale?: string;
  readonly revision: number;
  readonly source: string;
  readonly timestamp: string;
}

export interface PlanningLedgerItemView {
  readonly blocker?: string;
  readonly itemId: string;
  readonly linkedDecisionRefs: readonly string[];
  readonly linkedEventIds: readonly string[];
  readonly linkedTaskIds: readonly string[];
  readonly revision: number;
  readonly status: PlanningLedgerItemStatus;
  readonly summary: string;
  readonly updatedAt: string;
}

export interface PlanningLedgerBlockerView {
  readonly blocker?: string;
  readonly itemId: string;
  readonly revision: number;
  readonly summary: string;
}

interface BuildProjectedLedgerViewInput {
  readonly assumptions: readonly string[];
  readonly constraints: readonly string[];
  readonly createdAt?: string;
  readonly createdBy?: string;
  readonly currentRevision: number;
  readonly goal?: string;
  readonly items: ReadonlyMap<string, MutableLedgerItem>;
  readonly ledgerId: string;
  readonly links: readonly PlanningLedgerLinkView[];
  readonly project: string;
  readonly revisions: readonly PlanningLedgerRevisionView[];
  readonly status: PlanningLedgerStatus;
  readonly updatedAt: string;
  readonly updatedBy: string;
}

interface ProjectedLedgerViewData {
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

function toItemView(item: MutableLedgerItem): PlanningLedgerItemView {
  return {
    blocker: item.blocker,
    itemId: item.itemId,
    linkedDecisionRefs: [...item.linkedDecisionRefs].sort(),
    linkedEventIds: [...item.linkedEventIds].sort(),
    linkedTaskIds: [...item.linkedTaskIds].sort(),
    revision: item.revision,
    status: item.status,
    summary: item.summary,
    updatedAt: item.updatedAt,
  };
}

export function buildProjectedLedgerView(
  input: BuildProjectedLedgerViewInput,
): ProjectedLedgerViewData {
  const itemViews = [...input.items.values()].map(toItemView).sort((left, right) =>
    left.itemId.localeCompare(right.itemId),
  );
  const openItems: PlanningLedgerItemView[] = [];
  const blockers: PlanningLedgerBlockerView[] = [];
  for (const item of itemViews) {
    if (item.status === "open") openItems.push(item);
    if (item.status === "blocked" || item.blocker !== undefined) blockers.push({
      blocker: item.blocker,
      itemId: item.itemId,
      revision: item.revision,
      summary: item.summary,
    });
  }
  const linkedArtifactsBuilder = createLinkedArtifactSets();
  const linkedTaskIds = new Set<string>();
  for (const item of itemViews) {
    for (const taskId of item.linkedTaskIds) {
      linkedTaskIds.add(taskId);
      linkedArtifactsBuilder.tasks.add(taskId);
    }
    for (const decisionRef of item.linkedDecisionRefs) {
      linkedArtifactsBuilder.decisions.add(decisionRef);
    }
    for (const eventId of item.linkedEventIds) {
      linkedArtifactsBuilder.evidenceEvents.add(eventId);
    }
  }
  for (const link of input.links) {
    categorizeLink(linkedArtifactsBuilder, link);
    if (link.linkType === "task" || link.linkType === "rework_task") {
      linkedTaskIds.add(link.targetId);
    }
  }
  const linkedArtifacts = toLinkedArtifactsView(linkedArtifactsBuilder);

  return {
    assumptions: input.assumptions,
    blockers,
    constraints: input.constraints,
    createdAt: input.createdAt,
    createdBy: input.createdBy,
    currentRevision: input.currentRevision,
    goal: input.goal,
    items: itemViews,
    ledgerId: input.ledgerId,
    linkedArtifacts,
    linkedTaskIds: [...linkedTaskIds].sort(),
    links: [...input.links].sort((left, right) => {
      const byRevision = left.revision - right.revision;
      if (byRevision !== 0) return byRevision;
      return left.itemId.localeCompare(right.itemId);
    }),
    openItems,
    project: input.project,
    revisions: input.revisions,
    status: input.status,
    updatedAt: input.updatedAt,
    updatedBy: input.updatedBy,
  };
}
