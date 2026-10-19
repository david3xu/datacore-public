import { describe, expect, test } from "bun:test";

import { ContextService } from "../../src/features/context/service.ts";
import { TaskBriefService } from "../../src/features/front-door/task-brief.ts";
import type { FactsService } from "../../src/features/facts/service.ts";
import type { PlanningLedgersService } from "../../src/features/planning-ledgers/service.ts";
import type { PlanningLedgerView } from "../../src/features/planning-ledgers/projection.ts";
import type { TasksService } from "../../src/features/tasks/service.ts";
import type {
  TaskTeamState,
  TaskView,
} from "../../src/features/tasks/types.ts";
import type { WorkersService } from "../../src/features/workers/service.ts";
import type {
  ListWorkerSessionsResult,
  WorkerSessionsService,
} from "../../src/features/workers/sessions.ts";

const PROJECT = "warm-start-task-brief-test";
const TASK_ID = "019f1111-0000-7000-8000-000000000001";
const SESSION_EVENT_ID = "019f1111-0000-7000-8000-000000000030";
const SESSION_EXTERNAL_ID = "codex-thread-abc";
const SESSION_TOOL = "codex";
const LEDGER_ID = "ledger-task-brief-test";
const LEDGER_ITEM_ID = "item-task-brief-test";

function makeTaskView(overrides: Partial<TaskView> = {}): TaskView {
  return {
    assignedTo: "cursor",
    createdAt: "2026-05-27T10:00:00.000Z",
    dependsOn: ["upstream-task-1"],
    evidence: ["design_note"],
    eventCount: 2,
    events: [
      {
        content: "task created",
        context: { task_id: TASK_ID },
        eventId: "019f1111-0000-7000-8000-000000000010",
        source: "tech-lead",
        status: "created",
        timestamp: "2026-05-27T10:00:00.000Z",
        type: "task_start",
      },
      {
        content: "task action: send_to_review",
        context: { action: "send_to_review" },
        eventId: "019f1111-0000-7000-8000-000000000020",
        source: "cursor",
        status: "in_progress",
        timestamp: "2026-05-27T11:00:00.000Z",
        type: "task_action_request",
      },
    ],
    phase: "implementation" as TaskView["phase"],
    project: PROJECT,
    requiredEvidence: ["design_note", "test_run"],
    status: "in_progress" as TaskView["status"],
    summary: "Implement task brief assembly",
    taskId: TASK_ID,
    taskType: "implementation",
    updatedAt: "2026-05-27T11:00:00.000Z",
    workspaceIntent: {
      kind: "existing_repo",
      targetRepoPath: "/Users/me/repo",
    } as TaskView["workspaceIntent"],
    ...overrides,
  };
}

function makeTeamState(overrides: Partial<TaskTeamState> = {}): TaskTeamState {
  return {
    eligibleWorkers: [],
    lifecycleReadiness: {
      blockers: [
        {
          category: "missing_required_evidence",
          missingEvidence: ["test_run"],
          reason: "Task missing required evidence: test_run.",
        },
      ],
      ready: false,
      summary: "Task is missing required evidence.",
    },
    phase: "implementation" as TaskTeamState["phase"],
    project: PROJECT,
    status: "in_progress" as TaskTeamState["status"],
    summary: "Implement task brief assembly",
    taskId: TASK_ID,
    taskType: "implementation",
    wakeReadiness: { ready: false, blockers: [] } as TaskTeamState["wakeReadiness"],
    ...overrides,
  };
}

function makeTasksStub(
  view: TaskView | (() => Promise<TaskView>),
  teamState: TaskTeamState | (() => Promise<TaskTeamState>) | "throw" = makeTeamState(),
): Pick<TasksService, "getTask" | "getTaskTeamState"> {
  return {
    getTask: async () => (typeof view === "function" ? await view() : view),
    getTaskTeamState: async () => {
      if (teamState === "throw") {
        throw new Error("team state read failed");
      }
      return typeof teamState === "function" ? await teamState() : teamState;
    },
  };
}

const factsStub: Pick<FactsService, "listFacts"> = {
  listFacts: async () => ({
    count: 0,
    project: PROJECT,
    results: [],
  }),
};

const workersStub = {} as unknown as WorkersService;

type WorkerSessionView = ListWorkerSessionsResult["sessions"][number];

function makeSessionView(
  overrides: Partial<WorkerSessionView> = {},
): WorkerSessionView {
  return {
    eventId: SESSION_EVENT_ID,
    externalSessionId: SESSION_EXTERNAL_ID,
    lastUsedAt: "2026-05-27T11:30:00.000Z",
    openedAt: "2026-05-27T11:00:00.000Z",
    ownerAgent: "codex-worker@gpt-6-luna",
    project: PROJECT,
    resumeSupported: true,
    state: "active",
    taskId: TASK_ID,
    tool: SESSION_TOOL,
    updatedAt: "2026-05-27T11:30:00.000Z",
    ...overrides,
  };
}

function makeWorkerSessionsStub(
  sessions: readonly WorkerSessionView[] | "throw" = [],
): Pick<WorkerSessionsService, "listWorkerSessions"> {
  return {
    listWorkerSessions: async () => {
      if (sessions === "throw") {
        throw new Error("session projection read failed");
      }
      return {
        count: sessions.length,
        project: PROJECT,
        sessions,
      };
    },
  };
}

const emptyWorkerSessionsStub = makeWorkerSessionsStub([]);

function makeLedgerView(
  overrides: Partial<PlanningLedgerView> = {},
): PlanningLedgerView {
  return {
    assumptions: [],
    blockers: [],
    constraints: [],
    createdAt: "2026-05-27T09:00:00.000Z",
    createdBy: "tech-lead",
    currentRevision: 2,
    goal: "Plan: integrate task brief assembly",
    items: [
      {
        itemId: LEDGER_ITEM_ID,
        linkedDecisionRefs: [],
        linkedEventIds: [],
        linkedTaskIds: [TASK_ID],
        revision: 2,
        status: "open",
        summary: "Stand up Runtime-owned task brief",
        updatedAt: "2026-05-27T10:30:00.000Z",
      },
    ],
    ledgerId: LEDGER_ID,
    linkedArtifacts: {
      decisions: [],
      evidenceEvents: [],
      lessons: [],
      reviewVerdicts: [],
      reworkTasks: [],
      tasks: [TASK_ID],
      workerSessions: [],
      frontDoorSessions: [],
    } as unknown as PlanningLedgerView["linkedArtifacts"],
    linkedTaskIds: [TASK_ID],
    links: [],
    openItems: [],
    project: PROJECT,
    revisions: [],
    status: "open",
    updatedAt: "2026-05-27T10:30:00.000Z",
    updatedBy: "tech-lead",
    ...overrides,
  };
}

function makePlanningLedgersStub(
  ledgers: readonly PlanningLedgerView[] | "throw" = [],
): Pick<PlanningLedgersService, "listPlanningLedgers"> {
  return {
    listPlanningLedgers: async () => {
      if (ledgers === "throw") {
        throw new Error("planning-ledger projection read failed");
      }
      return {
        count: ledgers.length,
        ledgers,
        project: PROJECT,
      };
    },
  };
}

const emptyPlanningLedgersStub = makePlanningLedgersStub([]);

const emptyEventStore = {
  listRecent: async () => [],
  listTaskHistory: async () => ({ events: [], hasMore: false }),
  listFacts: async () => [],
  // The other StorageAdapter methods are not exercised by warm_start's
  // base layers when there are no stored events; cast through unknown
  // to satisfy the structural type for this unit test.
} as unknown as ConstructorParameters<typeof ContextService>[0];

describe("warm_start task brief (ADR 0022 phase A)", () => {
  test("omits task_brief when caller does not pass task_id", async () => {
    const tasksStub = makeTasksStub(makeTaskView());
    const briefService = new TaskBriefService(
      tasksStub as TasksService,
      factsStub as FactsService,
      workersStub,
      emptyWorkerSessionsStub,
      emptyPlanningLedgersStub,
    );
    const contextService = new ContextService(emptyEventStore, briefService);

    const response = await contextService.assembleWarmStart({
      agent: "cursor",
      project: PROJECT,
    });

    expect("task_brief" in response).toBe(false);
  });

  test("returns task_brief: null when task_id is set but task is missing", async () => {
    const tasksStub: Pick<TasksService, "getTask" | "getTaskTeamState"> = {
      getTask: async () => {
        throw new Error("not found");
      },
      getTaskTeamState: async () => {
        throw new Error("should not be called");
      },
    };
    const briefService = new TaskBriefService(
      tasksStub as TasksService,
      factsStub as FactsService,
      workersStub,
      emptyWorkerSessionsStub,
      emptyPlanningLedgersStub,
    );
    const contextService = new ContextService(emptyEventStore, briefService);

    const response = await contextService.assembleWarmStart({
      agent: "cursor",
      project: PROJECT,
      taskId: TASK_ID,
    });

    expect(response.task_brief).toBeNull();
  });

  test("returns structured task_brief when task_id resolves", async () => {
    const tasksStub = makeTasksStub(makeTaskView(), makeTeamState());
    const briefService = new TaskBriefService(
      tasksStub as TasksService,
      factsStub as FactsService,
      workersStub,
      emptyWorkerSessionsStub,
      emptyPlanningLedgersStub,
    );
    const contextService = new ContextService(emptyEventStore, briefService);

    const response = await contextService.assembleWarmStart({
      agent: "cursor",
      project: PROJECT,
      taskId: TASK_ID,
    });

    expect(response.task_brief).not.toBeNull();
    const brief = response.task_brief!;
    expect(brief.task_id).toBe(TASK_ID);
    expect(brief.project).toBe(PROJECT);
    expect(brief.summary).toBe("Implement task brief assembly");
    expect(brief.phase).toBe("implementation");
    expect(brief.status).toBe("in_progress");
    expect(brief.assigned_to).toBe("cursor");
    expect(brief.task_type).toBe("implementation");
    expect(brief.dependencies).toEqual(["upstream-task-1"]);
    expect(brief.required_evidence).toEqual(["design_note", "test_run"]);
    expect(brief.evidence_present).toEqual(["design_note"]);
    expect(brief.evidence_missing).toEqual(["test_run"]);
    expect(brief.workspace_intent).toEqual({
      kind: "existing_repo",
      target_repo_path: "/Users/me/repo",
    });
    expect(brief.latest_blocker).toEqual({
      category: "missing_required_evidence",
      missing_evidence: ["test_run"],
      reason: "Task missing required evidence: test_run.",
    });
    expect(brief.latest_actions.length).toBeGreaterThan(0);
    expect(brief.latest_actions[0]?.action).toBe("send_to_review");
    expect(brief.brief_event_id).toBe(
      "019f1111-0000-7000-8000-000000000020",
    );
    expect(brief.assembled_at).toEqual(
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    );
    // controlling_decisions remains best-effort in Phase A; assert
    // structural type only. worker_session and linked_ledger_items are
    // now populated by projection joins and are exercised separately
    // below; here, with the empty stubs, both come back empty/null.
    expect(Array.isArray(brief.controlling_decisions)).toBe(true);
    expect(brief.linked_ledger_items).toEqual([]);
    expect(brief.worker_session).toBeNull();
    expect(brief.current_lease).toBeNull();
  });

  test("LT preamble section is included when task_brief resolves", async () => {
    const tasksStub = makeTasksStub(makeTaskView(), makeTeamState());
    const briefService = new TaskBriefService(
      tasksStub as TasksService,
      factsStub as FactsService,
      workersStub,
      emptyWorkerSessionsStub,
      emptyPlanningLedgersStub,
    );
    const contextService = new ContextService(emptyEventStore, briefService);

    const response = await contextService.assembleWarmStart({
      agent: "cursor",
      project: PROJECT,
      taskId: TASK_ID,
    });

    expect(response.layers_included).toContain("LT");
    expect(response.preamble).toContain(`Task brief: ${TASK_ID}`);
    expect(response.preamble).toContain("Implement task brief assembly");
  });

  test("rejects empty-string task_id with 422 ConfigurationError", async () => {
    const tasksStub = makeTasksStub(makeTaskView());
    const briefService = new TaskBriefService(
      tasksStub as TasksService,
      factsStub as FactsService,
      workersStub,
      emptyWorkerSessionsStub,
      emptyPlanningLedgersStub,
    );
    const contextService = new ContextService(emptyEventStore, briefService);

    await expect(
      contextService.assembleWarmStart({
        agent: "cursor",
        project: PROJECT,
        taskId: "   ",
      }),
    ).rejects.toThrow(/task_id/);
  });

  test("task_brief is structurally returned even when LT was budget-dropped", async () => {
    const tasksStub = makeTasksStub(makeTaskView(), makeTeamState());
    const briefService = new TaskBriefService(
      tasksStub as TasksService,
      factsStub as FactsService,
      workersStub,
      emptyWorkerSessionsStub,
      emptyPlanningLedgersStub,
    );
    const contextService = new ContextService(emptyEventStore, briefService);

    // 1-token budget forces every droppable layer (including LT) out of
    // the preamble. Structured task_brief must still come back so
    // dispatched workers do not lose machine-readable context just
    // because the human-facing preamble was tight.
    const response = await contextService.assembleWarmStart({
      agent: "cursor",
      budgetTokens: 1,
      project: PROJECT,
      taskId: TASK_ID,
    });

    expect(response.layers_dropped).toContain("LT");
    expect(response.task_brief).not.toBeNull();
    expect(response.task_brief!.task_id).toBe(TASK_ID);
  });

  test("gracefully degrades when team state read fails", async () => {
    const tasksStub = makeTasksStub(makeTaskView(), "throw");
    const briefService = new TaskBriefService(
      tasksStub as TasksService,
      factsStub as FactsService,
      workersStub,
      emptyWorkerSessionsStub,
      emptyPlanningLedgersStub,
    );
    const contextService = new ContextService(emptyEventStore, briefService);

    const response = await contextService.assembleWarmStart({
      agent: "cursor",
      project: PROJECT,
      taskId: TASK_ID,
    });

    expect(response.task_brief).not.toBeNull();
    expect(response.task_brief!.latest_blocker).toBeNull();
    expect(response.task_brief!.current_lease).toBeNull();
    // Task-derived fields still populate even when team state fails.
    expect(response.task_brief!.summary).toBe("Implement task brief assembly");
  });
});

describe("task_brief worker_session join (ADR 0022 Phase A wiring)", () => {
  test("surfaces the most recent active worker_session when one exists", async () => {
    const tasksStub = makeTasksStub(makeTaskView(), makeTeamState());
    const briefService = new TaskBriefService(
      tasksStub as TasksService,
      factsStub as FactsService,
      workersStub,
      makeWorkerSessionsStub([makeSessionView()]),
      emptyPlanningLedgersStub,
    );
    const contextService = new ContextService(emptyEventStore, briefService);

    const response = await contextService.assembleWarmStart({
      agent: "cursor",
      project: PROJECT,
      taskId: TASK_ID,
    });

    expect(response.task_brief).not.toBeNull();
    expect(response.task_brief!.worker_session).toEqual({
      event_id: SESSION_EVENT_ID,
      external_session_id: SESSION_EXTERNAL_ID,
      resume_supported: true,
      state: "active",
      tool: SESSION_TOOL,
    });
  });

  test("returns null worker_session when no sessions match the task", async () => {
    const tasksStub = makeTasksStub(makeTaskView(), makeTeamState());
    const briefService = new TaskBriefService(
      tasksStub as TasksService,
      factsStub as FactsService,
      workersStub,
      makeWorkerSessionsStub([]),
      emptyPlanningLedgersStub,
    );
    const contextService = new ContextService(emptyEventStore, briefService);

    const response = await contextService.assembleWarmStart({
      agent: "cursor",
      project: PROJECT,
      taskId: TASK_ID,
    });

    expect(response.task_brief).not.toBeNull();
    expect(response.task_brief!.worker_session).toBeNull();
    // Other brief fields still populate alongside the null session.
    expect(response.task_brief!.summary).toBe("Implement task brief assembly");
  });

  test("surfaces closed-state sessions with state=\"closed\"", async () => {
    const tasksStub = makeTasksStub(makeTaskView(), makeTeamState());
    const briefService = new TaskBriefService(
      tasksStub as TasksService,
      factsStub as FactsService,
      workersStub,
      makeWorkerSessionsStub([
        makeSessionView({ resumeSupported: false, state: "closed" }),
      ]),
      emptyPlanningLedgersStub,
    );
    const contextService = new ContextService(emptyEventStore, briefService);

    const response = await contextService.assembleWarmStart({
      agent: "cursor",
      project: PROJECT,
      taskId: TASK_ID,
    });

    expect(response.task_brief).not.toBeNull();
    expect(response.task_brief!.worker_session).toEqual({
      event_id: SESSION_EVENT_ID,
      external_session_id: SESSION_EXTERNAL_ID,
      resume_supported: false,
      state: "closed",
      tool: SESSION_TOOL,
    });
  });

  test("gracefully degrades when worker_session projection read throws", async () => {
    const tasksStub = makeTasksStub(makeTaskView(), makeTeamState());
    const briefService = new TaskBriefService(
      tasksStub as TasksService,
      factsStub as FactsService,
      workersStub,
      makeWorkerSessionsStub("throw"),
      emptyPlanningLedgersStub,
    );
    const contextService = new ContextService(emptyEventStore, briefService);

    const response = await contextService.assembleWarmStart({
      agent: "cursor",
      project: PROJECT,
      taskId: TASK_ID,
    });

    expect(response.task_brief).not.toBeNull();
    expect(response.task_brief!.worker_session).toBeNull();
    // Other brief fields still populate; the brief never fails just
    // because the session projection is unreadable.
    expect(response.task_brief!.summary).toBe("Implement task brief assembly");
    expect(response.task_brief!.brief_event_id).toBe(
      "019f1111-0000-7000-8000-000000000020",
    );
  });
});

describe("task_brief linked_ledger_items join (ADR 0020 / ADR 0022 Phase A wiring)", () => {
  test("surfaces ledger items that back-reference the task via item.linkedTaskIds", async () => {
    const tasksStub = makeTasksStub(makeTaskView(), makeTeamState());
    const briefService = new TaskBriefService(
      tasksStub as TasksService,
      factsStub as FactsService,
      workersStub,
      emptyWorkerSessionsStub,
      makePlanningLedgersStub([makeLedgerView()]),
    );
    const contextService = new ContextService(emptyEventStore, briefService);

    const response = await contextService.assembleWarmStart({
      agent: "cursor",
      project: PROJECT,
      taskId: TASK_ID,
    });

    expect(response.task_brief).not.toBeNull();
    expect(response.task_brief!.linked_ledger_items).toEqual([
      {
        item_id: LEDGER_ITEM_ID,
        ledger_id: LEDGER_ID,
        revision: 2,
        status: "open",
        summary: "Stand up Runtime-owned task brief",
      },
    ]);
  });

  test("surfaces explicit ledger_link entries with link_type when present", async () => {
    const tasksStub = makeTasksStub(makeTaskView(), makeTeamState());
    const ledgerWithLink = makeLedgerView({
      items: [
        {
          itemId: LEDGER_ITEM_ID,
          // The item snapshot itself does NOT back-reference the task —
          // this case proves the explicit ledger_link event is enough on
          // its own to surface the item.
          linkedDecisionRefs: [],
          linkedEventIds: [],
          linkedTaskIds: [],
          revision: 3,
          status: "blocked",
          summary: "Pick up rework for task brief integration",
          updatedAt: "2026-05-27T11:00:00.000Z",
        },
      ],
      links: [
        {
          eventId: "019f1111-0000-7000-8000-000000000040",
          itemId: LEDGER_ITEM_ID,
          linkType: "rework_task",
          revision: 3,
          targetId: TASK_ID,
          timestamp: "2026-05-27T11:00:00.000Z",
        },
      ],
    });
    const briefService = new TaskBriefService(
      tasksStub as TasksService,
      factsStub as FactsService,
      workersStub,
      emptyWorkerSessionsStub,
      makePlanningLedgersStub([ledgerWithLink]),
    );
    const contextService = new ContextService(emptyEventStore, briefService);

    const response = await contextService.assembleWarmStart({
      agent: "cursor",
      project: PROJECT,
      taskId: TASK_ID,
    });

    expect(response.task_brief).not.toBeNull();
    expect(response.task_brief!.linked_ledger_items).toEqual([
      {
        item_id: LEDGER_ITEM_ID,
        ledger_id: LEDGER_ID,
        link_type: "rework_task",
        revision: 3,
        status: "blocked",
        summary: "Pick up rework for task brief integration",
      },
    ]);
  });

  test("returns empty array when no ledger references the task", async () => {
    const tasksStub = makeTasksStub(makeTaskView(), makeTeamState());
    const briefService = new TaskBriefService(
      tasksStub as TasksService,
      factsStub as FactsService,
      workersStub,
      emptyWorkerSessionsStub,
      makePlanningLedgersStub([]),
    );
    const contextService = new ContextService(emptyEventStore, briefService);

    const response = await contextService.assembleWarmStart({
      agent: "cursor",
      project: PROJECT,
      taskId: TASK_ID,
    });

    expect(response.task_brief).not.toBeNull();
    expect(response.task_brief!.linked_ledger_items).toEqual([]);
    // Other brief fields still populate alongside the empty linkage.
    expect(response.task_brief!.summary).toBe("Implement task brief assembly");
  });

  test("gracefully degrades when planning-ledger projection read throws", async () => {
    const tasksStub = makeTasksStub(makeTaskView(), makeTeamState());
    const briefService = new TaskBriefService(
      tasksStub as TasksService,
      factsStub as FactsService,
      workersStub,
      emptyWorkerSessionsStub,
      makePlanningLedgersStub("throw"),
    );
    const contextService = new ContextService(emptyEventStore, briefService);

    const response = await contextService.assembleWarmStart({
      agent: "cursor",
      project: PROJECT,
      taskId: TASK_ID,
    });

    expect(response.task_brief).not.toBeNull();
    expect(response.task_brief!.linked_ledger_items).toEqual([]);
    // Other brief fields still populate; the brief never fails just
    // because the planning-ledger projection is unreadable.
    expect(response.task_brief!.summary).toBe("Implement task brief assembly");
  });

  test("deterministically sorts items by (ledger_id, item_id) across ledgers", async () => {
    const tasksStub = makeTasksStub(makeTaskView(), makeTeamState());
    const FIRST_LEDGER_ID = "ledger-aaa";
    const SECOND_LEDGER_ID = "ledger-bbb";
    const FIRST_ITEM = "item-1";
    const SECOND_ITEM = "item-2";
    // Provide ledgers in reverse alphabetical order to prove the brief
    // collector sorts independently of the projection's return order.
    const ledgers = [
      makeLedgerView({
        items: [
          {
            itemId: SECOND_ITEM,
            linkedDecisionRefs: [],
            linkedEventIds: [],
            linkedTaskIds: [TASK_ID],
            revision: 1,
            status: "open",
            summary: "Item two on ledger bbb",
            updatedAt: "2026-05-27T11:00:00.000Z",
          },
        ],
        ledgerId: SECOND_LEDGER_ID,
      }),
      makeLedgerView({
        items: [
          {
            itemId: FIRST_ITEM,
            linkedDecisionRefs: [],
            linkedEventIds: [],
            linkedTaskIds: [TASK_ID],
            revision: 1,
            status: "open",
            summary: "Item one on ledger aaa",
            updatedAt: "2026-05-27T11:00:00.000Z",
          },
        ],
        ledgerId: FIRST_LEDGER_ID,
      }),
    ];
    const briefService = new TaskBriefService(
      tasksStub as TasksService,
      factsStub as FactsService,
      workersStub,
      emptyWorkerSessionsStub,
      makePlanningLedgersStub(ledgers),
    );
    const contextService = new ContextService(emptyEventStore, briefService);

    const response = await contextService.assembleWarmStart({
      agent: "cursor",
      project: PROJECT,
      taskId: TASK_ID,
    });

    expect(response.task_brief).not.toBeNull();
    const items = response.task_brief!.linked_ledger_items;
    expect(items.length).toBe(2);
    expect(items[0]!.ledger_id).toBe(FIRST_LEDGER_ID);
    expect(items[1]!.ledger_id).toBe(SECOND_LEDGER_ID);
  });
});
