import { describe, expect, test } from "bun:test";
import { WORKSPACE_TASK_TYPE, isActiveTaskStatus } from "@datacore/lifecycle-vocabulary";

import type {
  ClaimTaskLeaseInput,
  CreateAgentRecordInput,
  EventListFilters,
  FactListFilters,
  ProjectedFact,
  ReleaseTaskLeaseInput,
  StoredAgentCredential,
  StoredAgentRecord,
  TaskHistoryFilters,
  TaskHistoryScanResult,
  TaskLeaseRecord,
} from "../../src/adapters/storage/contract.ts";
import type { StorageAdapter } from "../../src/adapters/storage/contract.ts";
import { FrontDoorLedgerTasksService } from "../../src/features/front-door/ledger-tasks.ts";
import type { MemoryService } from "../../src/features/memory/service.ts";
import { PlanningLedgersService } from "../../src/features/planning-ledgers/service.ts";
import { TasksService } from "../../src/features/tasks/service.ts";
import { isDatacoreError } from "../../src/platform/errors/index.ts";
import { buildEnvelope, type StoredEvent } from "../../src/platform/events/envelope.ts";
import { createWorkersService as createTestWorkersService } from "./tasks-lifecycle-fixtures.ts";
import {
  latestNonEmptyTaskContextString,
  statusForEvent,
} from "./task-event-projections.ts";

const DEFAULT_PROJECT = "front-door-ledger-task-test";

class InMemoryStorage implements StorageAdapter {
  readonly events: StoredEvent[] = [];

  async init(): Promise<void> {}

  async append(event: StoredEvent): Promise<StoredEvent> {
    this.events.push(event);
    return event;
  }

  async listRecent(filters: EventListFilters): Promise<StoredEvent[]> {
    return [...this.events]
      .filter((event) => {
        if (filters.projects && !filters.projects.includes(event.project)) return false;
        if (filters.source && event.source !== filters.source) return false;
        if (filters.type && event.type !== filters.type) return false;
        if (filters.since && event.timestamp < filters.since) return false;
        if (filters.until && event.timestamp > filters.until) return false;
        return true;
      })
      .sort((left, right) => right.timestamp.localeCompare(left.timestamp))
      .slice(0, filters.limit);
  }

  async healthcheck(): Promise<{ healthy: boolean; detail?: string }> {
    return { healthy: true };
  }

  async eventCount(): Promise<number | null> {
    return this.events.length;
  }

  async projectedFactCount(): Promise<number | null> {
    return 0;
  }

  async listTaskHistory(filters: TaskHistoryFilters): Promise<TaskHistoryScanResult> {
    const taskEvents = this.events.filter((event) => {
      if (!event.type.startsWith("task_")) return false;
      if (filters.projects && !filters.projects.includes(event.project)) return false;
      const taskId = typeof event.context?.task_id === "string" ? event.context.task_id : undefined;
      if (!taskId) return false;
      if (filters.taskId && taskId !== filters.taskId) return false;
      return true;
    });

    const grouped = new Map<string, StoredEvent[]>();
    for (const event of taskEvents) {
      const taskId = event.context?.task_id as string;
      const key = `${event.project}\u0000${taskId}`;
      const bucket = grouped.get(key) ?? [];
      bucket.push(event);
      grouped.set(key, bucket);
    }

    const selected = [...grouped.values()]
      .filter((events) => {
        const latest = events[events.length - 1];
        if (!latest) return false;
        const latestStatus = statusForEvent(latest);
        const latestAssignedTo = latestNonEmptyTaskContextString(events, "assigned_to");
        const latestTaskType = latestNonEmptyTaskContextString(events, "task_type");

        if (filters.assignedTo && latestAssignedTo !== filters.assignedTo) return false;
        if (filters.taskType && latestTaskType !== filters.taskType) return false;
        if (filters.statusFilter === "all") return true;
        if (filters.statusFilter === "active") {
          return isActiveTaskStatus(latestStatus);
        }
        return latestStatus === filters.statusFilter;
      })
      .slice(0, filters.limit);

    return { events: selected.flat(), totalTasks: selected.length };
  }

  async listFacts(_filters: FactListFilters): Promise<ProjectedFact[]> {
    throw new Error("listFacts is not used in front-door ledger task tests");
  }

  async rebuildFactsProjection(): Promise<{ rebuilt: number }> {
    throw new Error("rebuildFactsProjection is not used in front-door ledger task tests");
  }

  async findActiveAgentById(_agentId: string): Promise<StoredAgentRecord | null> {
    throw new Error("findActiveAgentById is not used in front-door ledger task tests");
  }

  async findActiveAgentByTokenDigest(_tokenDigest: string): Promise<StoredAgentCredential | null> {
    throw new Error("findActiveAgentByTokenDigest is not used in front-door ledger task tests");
  }

  async createAgent(_input: CreateAgentRecordInput): Promise<StoredAgentRecord> {
    throw new Error("createAgent is not used in front-door ledger task tests");
  }

  async revokeAgent(_agentId: string): Promise<StoredAgentRecord | null> {
    throw new Error("revokeAgent is not used in front-door ledger task tests");
  }

  async listAgents(_includeRevoked: boolean): Promise<readonly StoredAgentRecord[]> {
    throw new Error("listAgents is not used in front-door ledger task tests");
  }

  async claimTaskLease(
    _input: ClaimTaskLeaseInput,
    _auditEvent: StoredEvent,
  ): Promise<TaskLeaseRecord> {
    throw new Error("claimTaskLease is not used in front-door ledger task tests");
  }

  async getActiveTaskLease(_project: string, _taskId: string): Promise<TaskLeaseRecord | null> {
    return null;
  }

  async releaseTaskLease(_input: ReleaseTaskLeaseInput): Promise<TaskLeaseRecord | null> {
    throw new Error("releaseTaskLease is not used in front-door ledger task tests");
  }
}

function createServices(): {
  readonly cleanup: () => void;
  readonly helper: FrontDoorLedgerTasksService;
  readonly storage: InMemoryStorage;
} {
  const storage = new InMemoryStorage();
  const memory = {
    appendEvent: async (payload: Record<string, unknown>): Promise<StoredEvent> => {
      const event = buildEnvelope(
        "project" in payload ? payload : { ...payload, project: DEFAULT_PROJECT },
      );
      storage.events.push(event);
      return event;
    },
  } as unknown as MemoryService;
  const workers = createTestWorkersService(
    { server_name: "datacore", workers: [] },
    { contract: "launcher_session_best_effort_v1", workers: [] },
  );
  const tasks = new TasksService(storage, memory);
  const ledgers = new PlanningLedgersService(storage);
  return {
    cleanup: workers.cleanup,
    helper: new FrontDoorLedgerTasksService(tasks, ledgers, memory, workers.workers),
    storage,
  };
}

async function expectDatacoreError(
  action: Promise<unknown>,
  expected: { readonly message: string; readonly status: number },
): Promise<void> {
  try {
    await action;
    throw new Error("Expected Datacore error.");
  } catch (error) {
    expect(isDatacoreError(error)).toBe(true);
    if (!isDatacoreError(error)) throw error;
    expect(error.status).toBe(expected.status);
    expect(error.message).toBe(expected.message);
  }
}

describe("FrontDoorLedgerTasksService", () => {
  function openLedger(storage: { readonly events: StoredEvent[] }, summary: string): void {
    storage.events.push(buildEnvelope({
      content: "Create ledger.",
      context: {
        goal: "Build the thing.",
        items: [{ item_id: "item-impl", status: "open", summary }],
        ledger_id: "ledger-brief",
        ledger_status: "open",
        revision: 1,
      },
      project: DEFAULT_PROJECT,
      source: "claude-desktop",
      type: "ledger_create",
    }));
  }

  test("refuses a rework with no summary, rather than dispatching the original brief", async () => {
    // `content` sets the ledger_link event's text, not the task brief, and an
    // omitted summary silently inherits the ledger item's. On 2026-08-28 a
    // rework created this way carried the round-1 CREATION brief: the worker
    // rebuilt a finished project and reported success. For a rework the
    // inherited brief describes the very work being reworked, so it is never
    // right.
    const { cleanup, helper, storage } = createServices();
    try {
      openLedger(storage, "Create the evlog project from scratch.");
      let threw = false;
      try {
        await helper.createTaskFromPlanningLedger({
          content: "REWORK: fix blank-line handling and non-object JSON.",
          decisionRef: "ADR-0020",
          itemId: "item-impl",
          ledgerId: "ledger-brief",
          phase: "implementation",
          project: DEFAULT_PROJECT,
          reworkOf: "task-original",
          source: "claude-desktop",
          taskId: "task-rework",
        });
      } catch (error) {
        threw = true;
        expect(isDatacoreError(error)).toBe(true);
        expect(String((error as Error).message)).toContain("explicit summary");
      }
      expect(threw).toBe(true);
      // Nothing partially written: no task, no ledger revision burned.
      expect(storage.events.some((e) => e.type === "task_start")).toBe(false);
      expect(storage.events.some((e) => e.type === "ledger_link")).toBe(false);
    } finally {
      cleanup();
    }
  });

  test("accepts a rework that states its own brief", async () => {
    const { cleanup, helper, storage } = createServices();
    try {
      openLedger(storage, "Create the evlog project from scratch.");
      const result = await helper.createTaskFromPlanningLedger({
        decisionRef: "ADR-0020",
        itemId: "item-impl",
        ledgerId: "ledger-brief",
        phase: "implementation",
        project: DEFAULT_PROJECT,
        reworkOf: "task-original",
        source: "claude-desktop",
        summary: "REWORK: fix blank-line handling and non-object JSON.",
        taskId: "task-rework",
      });
      expect(result.task_summary).toBe("REWORK: fix blank-line handling and non-object JSON.");
      expect(result.task_summary_inherited_from_ledger_item).toBe(false);
      const taskEvent = storage.events.find((event) => event.type === "task_start");
      expect(taskEvent?.context?.summary).toBe("REWORK: fix blank-line handling and non-object JSON.");
    } finally {
      cleanup();
    }
  });

  test("says when a non-rework task inherited its brief from the ledger item", async () => {
    // Ordinary creation still inherits, which is reasonable -- but the caller
    // could not previously tell which brief the worker would be dispatched with.
    const { cleanup, helper, storage } = createServices();
    try {
      openLedger(storage, "Implement the helper.");
      const result = await helper.createTaskFromPlanningLedger({
        content: "Linked for tracking.",
        decisionRef: "ADR-0020",
        itemId: "item-impl",
        ledgerId: "ledger-brief",
        phase: "implementation",
        project: DEFAULT_PROJECT,
        source: "claude-desktop",
        taskId: "task-inherited",
      });

      expect(result.task_summary).toBe("Implement the helper.");
      expect(result.task_summary_inherited_from_ledger_item).toBe(true);
      // content went to the LINK event, not the task -- the distinction that
      // caused the wrong-brief dispatch.
      const linkEvent = storage.events.find((event) => event.type === "ledger_link");
      expect(linkEvent?.content).toBe("Linked for tracking.");
      const taskEvent = storage.events.find((event) => event.type === "task_start");
      expect(taskEvent?.context?.summary).toBe("Implement the helper.");
    } finally {
      cleanup();
    }
  });

  test("creates a task from an open ledger item and appends a ledger task link", async () => {
    const { cleanup, helper, storage } = createServices();
    try {
      storage.events.push(buildEnvelope({
        content: "Create ledger.",
        context: {
          goal: "Implement AUTO1 helper.",
          items: [{ item_id: "item-impl", status: "open", summary: "Implement helper." }],
          ledger_id: "ledger-auto1",
          ledger_status: "open",
          revision: 1,
        },
        project: DEFAULT_PROJECT,
        source: "claude-desktop",
        type: "ledger_create",
      }));

      const result = await helper.createTaskFromPlanningLedger({
        decisionRef: "ADR-0020",
        itemId: "item-impl",
        ledgerId: "ledger-auto1",
        phase: "implementation",
        project: DEFAULT_PROJECT,
        requiredEvidence: ["test_output"],
        source: "claude-desktop",
        taskId: "task-auto1-impl",
      });

      expect(result.front_door_action).toBe("create_task_from_planning_ledger");
      expect(result.ledger_revision).toBe(2);
      expect(result.ledger_link_type).toBe("task");

      const taskEvent = storage.events.find((event) => event.type === "task_start");
      expect(taskEvent?.context?.task_id).toBe("task-auto1-impl");
      expect(taskEvent?.context?.summary).toBe("Implement helper.");
      expect(taskEvent?.context?.phase).toBe("implementation");
      expect(taskEvent?.context?.decision_ref).toBe("ADR-0020");
      expect(taskEvent?.context?.required_evidence).toEqual(["test_output"]);

      const linkEvent = storage.events.find((event) => event.type === "ledger_link");
      expect(linkEvent?.context?.ledger_id).toBe("ledger-auto1");
      expect(linkEvent?.context?.revision).toBe(2);
      expect(linkEvent?.context?.link).toEqual({
        item_id: "item-impl",
        link_type: "task",
        target_id: "task-auto1-impl",
      });
    } finally {
      cleanup();
    }
  });

  test("an explicit empty requiredEvidence array is recorded as an opt-out, not replaced by the default", async () => {
    const { cleanup, helper, storage } = createServices();
    try {
      storage.events.push(buildEnvelope({
        content: "Create ledger.",
        context: {
          goal: "Implement opt-out helper.",
          items: [{ item_id: "item-optout", status: "open", summary: "Implement helper." }],
          ledger_id: "ledger-optout",
          ledger_status: "open",
          revision: 1,
        },
        project: DEFAULT_PROJECT,
        source: "claude-desktop",
        type: "ledger_create",
      }));

      const result = await helper.createTaskFromPlanningLedger({
        decisionRef: "ADR-0020",
        itemId: "item-optout",
        ledgerId: "ledger-optout",
        phase: "implementation",
        project: DEFAULT_PROJECT,
        requiredEvidence: [],
        source: "claude-desktop",
        taskId: "task-optout-impl",
      });

      expect(result.front_door_action).toBe("create_task_from_planning_ledger");

      // The [] opt-out must persist verbatim: an implementation task created
      // with an explicit empty array must NOT inherit the implementation
      // discipline required_evidence default.
      const taskEvent = storage.events.find((event) => event.type === "task_start");
      expect(taskEvent?.context?.required_evidence).toEqual([]);
    } finally {
      cleanup();
    }
  });

  test("rejects non-open ledger items before creating a task", async () => {
    const { cleanup, helper, storage } = createServices();
    try {
      storage.events.push(buildEnvelope({
        content: "Create ledger.",
        context: {
          goal: "Implement AUTO1 helper.",
          items: [{ item_id: "item-done", status: "done", summary: "Already done." }],
          ledger_id: "ledger-auto1",
          ledger_status: "open",
          revision: 1,
        },
        project: DEFAULT_PROJECT,
        source: "claude-desktop",
        type: "ledger_create",
      }));

      await expectDatacoreError(
        helper.createTaskFromPlanningLedger({
          itemId: "item-done",
          ledgerId: "ledger-auto1",
          phase: "implementation",
          project: DEFAULT_PROJECT,
          source: "claude-desktop",
          taskId: "task-should-not-exist",
        }),
        {
          message: "Planning ledger item must be open before it can create a Runtime task.",
          status: 422,
        },
      );
      expect(storage.events.some((event) => event.type === "task_start")).toBe(false);
    } finally {
      cleanup();
    }
  });

  test("threads workspace intent into the created Runtime task context", async () => {
    const { cleanup, helper, storage } = createServices();
    try {
      storage.events.push(buildEnvelope({
        content: "Create ledger.",
        context: {
          goal: "Create a tiny demo app.",
          items: [{ item_id: "item-new-repo", status: "open", summary: "Create the app repo." }],
          ledger_id: "ledger-new-repo",
          ledger_status: "open",
          revision: 1,
        },
        project: DEFAULT_PROJECT,
        source: "claude-desktop",
        type: "ledger_create",
      }));

      await helper.createTaskFromPlanningLedger({
        decisionRef: "ADR-new-repo-demo",
        itemId: "item-new-repo",
        ledgerId: "ledger-new-repo",
        phase: "implementation",
        project: DEFAULT_PROJECT,
        source: "claude-desktop",
        taskId: "task-new-repo",
        taskType: WORKSPACE_TASK_TYPE.newRepo,
        workspaceIntent: {
          forbidden_paths: ["/repo/datacore-platform"],
          kind: "new_repo",
          target_github_repo: "owner/tiny-demo",
          target_repo_path: "/repo/tiny-demo",
        },
      });

      const taskEvent = storage.events.find((event) => event.type === "task_start");
      expect(taskEvent?.context?.task_type).toBe(WORKSPACE_TASK_TYPE.newRepo);
      expect(taskEvent?.context?.workspace_intent).toEqual({
        forbidden_paths: ["/repo/datacore-platform"],
        kind: "new_repo",
        target_github_repo: "owner/tiny-demo",
        target_repo_path: "/repo/tiny-demo",
      });
    } finally {
      cleanup();
    }
  });

  // Regression: install-bug #1 (2026-06-01). The previous implementation wrote
  // input.reviewerHint to context.reviewer_hint at the top level. That field is
  // not declared in services/runtime/contracts/event-schemas/_task-context.json
  // and the schema sets additionalProperties:false on context, so every
  // start_lifecycle_work call that supplied reviewer_hint failed schema
  // validation when the envelope reached the storage adapter. The fix stores
  // the hint under context.metadata.reviewer_hint, which the schema explicitly
  // permits as caller-owned structured data, and front-door/actions.ts reads
  // both locations so historical tasks remain compatible.
  test("reviewer_hint is stored under context.metadata, not the top-level context object", async () => {
    const { cleanup, helper, storage } = createServices();
    try {
      storage.events.push(buildEnvelope({
        content: "Create ledger.",
        context: {
          goal: "Implement helper.",
          items: [{ item_id: "item-impl", status: "open", summary: "Implement helper." }],
          ledger_id: "ledger-reviewer-hint",
          ledger_status: "open",
          revision: 1,
        },
        project: DEFAULT_PROJECT,
        source: "claude-desktop",
        type: "ledger_create",
      }));

      // The createTaskFromPlanningLedger call goes through MemoryService.appendEvent
      // → buildEnvelope → schema validation. If reviewer_hint lands at the top
      // level of context, this call rejects with additionalProperties.
      await helper.createTaskFromPlanningLedger({
        decisionRef: "ADR-reviewer-hint",
        itemId: "item-impl",
        ledgerId: "ledger-reviewer-hint",
        phase: "implementation",
        project: DEFAULT_PROJECT,
        reviewerHint: "codex-review@gpt-6.1-sol",
        source: "claude-desktop",
        taskId: "task-reviewer-hint",
      });

      const taskEvent = storage.events.find((event) => event.type === "task_start");
      expect(taskEvent).toBeTruthy();

      // The hint lives inside metadata.
      const metadata = taskEvent?.context?.metadata as Record<string, unknown> | undefined;
      expect(metadata).toBeTruthy();
      expect(metadata?.reviewer_hint).toBe("codex-review@gpt-6.1-sol");

      // The legacy top-level key is NOT written. Catches a future contributor
      // re-introducing the schema-violating shape.
      expect(taskEvent?.context?.reviewer_hint).toBeUndefined();
    } finally {
      cleanup();
    }
  });
});
