import type { PlanningLedgerLinkType } from "@datacore/lifecycle-vocabulary";

export interface PlanningLedgerLinkView {
  readonly eventId: string;
  readonly itemId: string;
  readonly linkType: PlanningLedgerLinkType;
  readonly revision: number;
  readonly targetId: string;
  readonly timestamp: string;
}

export interface PlanningLedgerLinkedArtifactsView {
  readonly decisions: readonly string[];
  readonly evidenceEvents: readonly string[];
  readonly frontDoorSessions: readonly string[];
  readonly lessons: readonly string[];
  readonly reviewVerdicts: readonly string[];
  readonly reworkTasks: readonly string[];
  readonly tasks: readonly string[];
  readonly workerSessions: readonly string[];
}

interface MutableLedgerItemLinks {
  readonly linkedDecisionRefs: Set<string>;
  readonly linkedEventIds: Set<string>;
  readonly linkedTaskIds: Set<string>;
}

interface AddItemSnapshotLinksInput {
  readonly eventId: string;
  readonly itemId: string;
  readonly linkedDecisionRefs: Iterable<string>;
  readonly linkedEventIds: Iterable<string>;
  readonly linkedTaskIds: Iterable<string>;
  readonly revision: number;
  readonly timestamp: string;
}

type PlanningLedgerLinkedArtifactSets = Record<
  keyof PlanningLedgerLinkedArtifactsView,
  Set<string>
>;

export function addLink(
  links: PlanningLedgerLinkView[],
  seenLinks: Set<string>,
  link: PlanningLedgerLinkView,
): void {
  const key = `${link.itemId}\u0000${link.linkType}\u0000${link.targetId}`;
  if (seenLinks.has(key)) {
    return;
  }

  seenLinks.add(key);
  links.push(link);
}

export function addItemSnapshotLinks(
  links: PlanningLedgerLinkView[],
  seenLinks: Set<string>,
  input: AddItemSnapshotLinksInput,
): void {
  for (const taskId of input.linkedTaskIds) {
    addLink(links, seenLinks, {
      eventId: input.eventId,
      itemId: input.itemId,
      linkType: "task",
      revision: input.revision,
      targetId: taskId,
      timestamp: input.timestamp,
    });
  }
  for (const decisionRef of input.linkedDecisionRefs) {
    addLink(links, seenLinks, {
      eventId: input.eventId,
      itemId: input.itemId,
      linkType: "decision",
      revision: input.revision,
      targetId: decisionRef,
      timestamp: input.timestamp,
    });
  }
  for (const linkedEventId of input.linkedEventIds) {
    addLink(links, seenLinks, {
      eventId: input.eventId,
      itemId: input.itemId,
      linkType: "evidence_event",
      revision: input.revision,
      targetId: linkedEventId,
      timestamp: input.timestamp,
    });
  }
}

export function createLinkedArtifactSets(): PlanningLedgerLinkedArtifactSets {
  return {
    decisions: new Set<string>(),
    evidenceEvents: new Set<string>(),
    frontDoorSessions: new Set<string>(),
    lessons: new Set<string>(),
    reviewVerdicts: new Set<string>(),
    reworkTasks: new Set<string>(),
    tasks: new Set<string>(),
    workerSessions: new Set<string>(),
  };
}

export function categorizeLink(
  artifacts: PlanningLedgerLinkedArtifactSets,
  link: PlanningLedgerLinkView,
): void {
  switch (link.linkType) {
    case "task":
      artifacts.tasks.add(link.targetId);
      return;
    case "decision":
      artifacts.decisions.add(link.targetId);
      return;
    case "evidence_event":
      artifacts.evidenceEvents.add(link.targetId);
      return;
    case "review_verdict":
      artifacts.reviewVerdicts.add(link.targetId);
      return;
    case "rework_task":
      artifacts.reworkTasks.add(link.targetId);
      return;
    case "lesson":
      artifacts.lessons.add(link.targetId);
      return;
    case "worker_session":
      artifacts.workerSessions.add(link.targetId);
      return;
    case "front_door_session":
      artifacts.frontDoorSessions.add(link.targetId);
      return;
  }
}

export function toLinkedArtifactsView(
  artifacts: PlanningLedgerLinkedArtifactSets,
): PlanningLedgerLinkedArtifactsView {
  return {
    decisions: [...artifacts.decisions].sort(),
    evidenceEvents: [...artifacts.evidenceEvents].sort(),
    frontDoorSessions: [...artifacts.frontDoorSessions].sort(),
    lessons: [...artifacts.lessons].sort(),
    reviewVerdicts: [...artifacts.reviewVerdicts].sort(),
    reworkTasks: [...artifacts.reworkTasks].sort(),
    tasks: [...artifacts.tasks].sort(),
    workerSessions: [...artifacts.workerSessions].sort(),
  };
}

export function updateItemLinks(
  item: MutableLedgerItemLinks | undefined,
  linkType: PlanningLedgerLinkType,
  targetId: string,
): void {
  if (!item) {
    return;
  }

  switch (linkType) {
    case "task":
      item.linkedTaskIds.add(targetId);
      return;
    case "decision":
      item.linkedDecisionRefs.add(targetId);
      return;
    case "evidence_event":
      item.linkedEventIds.add(targetId);
      return;
    case "rework_task":
    case "review_verdict":
    case "lesson":
    case "worker_session":
    case "front_door_session":
      return;
  }
}
