import { describe, expect, test } from "bun:test";

import type { EventListFilters, StorageAdapter } from "../../src/adapters/storage/contract.ts";
import { PlanningLedgersService } from "../../src/features/planning-ledgers/service.ts";
import type { EventContext, StoredEvent } from "../../src/platform/events/envelope.ts";

const PROJECT = "ledger-test";

class StubLedgerStorage {
  constructor(private readonly events: readonly StoredEvent[]) {}

  async listRecent(filters: EventListFilters): Promise<StoredEvent[]> {
    return [...this.events]
      .filter((event) => {
        if (filters.projects && !filters.projects.includes(event.project)) {
          return false;
        }
        if (filters.type && event.type !== filters.type) {
          return false;
        }
        return true;
      })
      .sort((left, right) => {
        const byTimestamp = right.timestamp.localeCompare(left.timestamp);
        return byTimestamp !== 0 ? byTimestamp : right.eventId.localeCompare(left.eventId);
      })
      .slice(0, filters.limit);
  }
}

function makeService(events: readonly StoredEvent[]): PlanningLedgersService {
  return new PlanningLedgersService(new StubLedgerStorage(events) as unknown as StorageAdapter);
}

function makeLedgerEvent(input: {
  readonly context: EventContext;
  readonly eventId?: string;
  readonly project?: string;
  readonly source?: string;
  readonly timestamp: string;
  readonly type: "ledger_create" | "ledger_revise" | "ledger_link" | "ledger_close";
}): StoredEvent {
  return {
    content: `${input.type} ${input.context.ledger_id}`,
    context: input.context,
    eventId: input.eventId ?? `${input.type}-${input.context.ledger_id}-${input.context.revision}`,
    project: input.project ?? PROJECT,
    source: input.source ?? "front-door@ledger-test",
    timestamp: input.timestamp,
    type: input.type,
  };
}

describe("PlanningLedgersService projection", () => {
  test("projects current state, revisions, open items, blockers, and linked tasks", async () => {
    const service = makeService([
      makeLedgerEvent({
        type: "ledger_link",
        timestamp: "2026-05-04T00:03:00Z",
        context: {
          ledger_id: "ledger-1",
          revision: 3,
          link: { item_id: "item-a", link_type: "task", target_id: "task-1" },
        },
      }),
      makeLedgerEvent({
        type: "ledger_link",
        timestamp: "2026-05-04T00:04:00Z",
        context: {
          ledger_id: "ledger-1",
          revision: 4,
          link: { item_id: "item-a", link_type: "review_verdict", target_id: "review-event-1" },
        },
      }),
      makeLedgerEvent({
        type: "ledger_link",
        timestamp: "2026-05-04T00:05:00Z",
        context: {
          ledger_id: "ledger-1",
          revision: 5,
          link: { item_id: "item-b", link_type: "rework_task", target_id: "task-rework-1" },
        },
      }),
      makeLedgerEvent({
        type: "ledger_link",
        timestamp: "2026-05-04T00:06:00Z",
        context: {
          ledger_id: "ledger-1",
          revision: 6,
          link: { item_id: "item-b", link_type: "lesson", target_id: "lesson-event-1" },
        },
      }),
      makeLedgerEvent({
        type: "ledger_link",
        timestamp: "2026-05-04T00:07:00Z",
        context: {
          ledger_id: "ledger-1",
          revision: 7,
          link: { item_id: "item-b", link_type: "worker_session", target_id: "worker-session-1" },
        },
      }),
      makeLedgerEvent({
        type: "ledger_link",
        timestamp: "2026-05-04T00:08:00Z",
        context: {
          ledger_id: "ledger-1",
          revision: 8,
          link: { item_id: "item-b", link_type: "front_door_session", target_id: "front-session-1" },
        },
      }),
      makeLedgerEvent({
        type: "ledger_revise",
        timestamp: "2026-05-04T00:02:00Z",
        context: {
          ledger_id: "ledger-1",
          revision: 2,
          rationale: "Need implementation decomposition.",
          assumptions: ["Runtime remains lifecycle authority."],
          items: [
            {
              item_id: "item-a",
              status: "blocked",
              summary: "Decide projection shape.",
              blocker: "ADR review pending.",
            },
            {
              item_id: "item-b",
              status: "open",
              summary: "Add read surface after projection is stable.",
            },
          ],
        },
      }),
      makeLedgerEvent({
        type: "ledger_create",
        timestamp: "2026-05-04T00:01:00Z",
        context: {
          ledger_id: "ledger-1",
          revision: 1,
          ledger_status: "open",
          goal: "Plan the Runtime-owned planning ledger.",
          constraints: ["Do not replace Coordinator routing."],
          items: [
            {
              item_id: "item-a",
              status: "open",
              summary: "Decide projection shape.",
              linked_decision_refs: ["ADR-0019"],
            },
          ],
        },
      }),
    ]);

    const ledger = await service.getPlanningLedger({ ledgerId: "ledger-1", project: PROJECT });

    expect(ledger).not.toBeNull();
    expect(ledger?.ledgerId).toBe("ledger-1");
    expect(ledger?.status).toBe("open");
    expect(ledger?.currentRevision).toBe(8);
    expect(ledger?.goal).toBe("Plan the Runtime-owned planning ledger.");
    expect(ledger?.assumptions).toEqual(["Runtime remains lifecycle authority."]);
    expect(ledger?.constraints).toEqual(["Do not replace Coordinator routing."]);
    expect(ledger?.revisions.map((revision) => revision.eventType)).toEqual([
      "ledger_create",
      "ledger_revise",
      "ledger_link",
      "ledger_link",
      "ledger_link",
      "ledger_link",
      "ledger_link",
      "ledger_link",
    ]);
    expect(ledger?.openItems.map((item) => item.itemId)).toEqual(["item-b"]);
    expect(ledger?.blockers).toEqual([
      {
        blocker: "ADR review pending.",
        itemId: "item-a",
        revision: 2,
        summary: "Decide projection shape.",
      },
    ]);
    expect(ledger?.linkedTaskIds).toEqual(["task-1", "task-rework-1"]);
    expect(ledger?.linkedArtifacts).toEqual({
      decisions: ["ADR-0019"],
      evidenceEvents: [],
      frontDoorSessions: ["front-session-1"],
      lessons: ["lesson-event-1"],
      reviewVerdicts: ["review-event-1"],
      reworkTasks: ["task-rework-1"],
      tasks: ["task-1"],
      workerSessions: ["worker-session-1"],
    });
    expect(ledger?.items.find((item) => item.itemId === "item-a")?.linkedDecisionRefs).toEqual([
      "ADR-0019",
    ]);
  });

  test("close events update status without satisfying lifecycle authority", async () => {
    const service = makeService([
      makeLedgerEvent({
        type: "ledger_create",
        timestamp: "2026-05-04T01:00:00Z",
        context: {
          ledger_id: "ledger-close",
          revision: 1,
          ledger_status: "open",
          goal: "Close a planning ledger.",
          items: [{ item_id: "item-a", status: "done", summary: "Capture close reason." }],
        },
      }),
      makeLedgerEvent({
        type: "ledger_close",
        timestamp: "2026-05-04T01:01:00Z",
        context: {
          ledger_id: "ledger-close",
          revision: 2,
          ledger_status: "closed",
          rationale: "Plan converted into governed tasks and evidence.",
        },
      }),
    ]);

    const ledger = await service.getPlanningLedger({ ledgerId: "ledger-close", project: PROJECT });

    expect(ledger?.status).toBe("closed");
    expect(ledger?.openItems).toEqual([]);
    expect(ledger?.revisions.map((revision) => revision.rationale)).toEqual([
      undefined,
      "Plan converted into governed tasks and evidence.",
    ]);
  });

  test("lists ledgers by project and status using projected latest state", async () => {
    const service = makeService([
      makeLedgerEvent({
        type: "ledger_create",
        timestamp: "2026-05-04T02:00:00Z",
        context: {
          ledger_id: "ledger-open",
          revision: 1,
          ledger_status: "open",
          goal: "Open ledger.",
        },
      }),
      makeLedgerEvent({
        type: "ledger_link",
        timestamp: "2026-05-04T02:01:00Z",
        context: {
          ledger_id: "ledger-open",
          revision: 2,
          link: { item_id: "item-open", link_type: "task", target_id: "task-linked" },
        },
      }),
      makeLedgerEvent({
        type: "ledger_create",
        timestamp: "2026-05-04T03:00:00Z",
        context: {
          ledger_id: "ledger-closed",
          revision: 1,
          ledger_status: "open",
          goal: "Closed ledger.",
        },
      }),
      makeLedgerEvent({
        type: "ledger_close",
        timestamp: "2026-05-04T03:01:00Z",
        context: {
          ledger_id: "ledger-closed",
          revision: 2,
          ledger_status: "closed",
          rationale: "Done.",
        },
      }),
      makeLedgerEvent({
        type: "ledger_create",
        project: "other-project",
        timestamp: "2026-05-04T04:00:00Z",
        context: {
          ledger_id: "ledger-other",
          revision: 1,
          ledger_status: "open",
          goal: "Other project ledger.",
        },
      }),
    ]);

    const openLedgers = await service.listPlanningLedgers({
      ledgerStatus: "open",
      project: PROJECT,
    });
    const closedLedgers = await service.listPlanningLedgers({
      ledgerStatus: "closed",
      project: PROJECT,
    });
    const linkedToTask = await service.listPlanningLedgers({
      linkedTaskId: "task-linked",
      project: PROJECT,
    });

    expect(openLedgers.project).toBe(PROJECT);
    expect(openLedgers.ledgers.map((ledger) => ledger.ledgerId)).toEqual(["ledger-open"]);
    expect(closedLedgers.ledgers.map((ledger) => ledger.ledgerId)).toEqual([
      "ledger-closed",
    ]);
    expect(linkedToTask.ledgers.map((ledger) => ledger.ledgerId)).toEqual(["ledger-open"]);
  });
});
