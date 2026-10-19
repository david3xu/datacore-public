import { describe, expect, test } from "bun:test";
import { WORKSPACE_TASK_TYPE } from "@datacore/lifecycle-vocabulary";

import { FrontDoorStartLifecycleWorkService } from "../../src/features/front-door/start-lifecycle-work.ts";
import type { FrontDoorLedgerTasksService } from "../../src/features/front-door/ledger-tasks.ts";
import type { MemoryService } from "../../src/features/memory/service.ts";
import type { PlanningLedgersService } from "../../src/features/planning-ledgers/service.ts";
import { ConfigurationError, isDatacoreError } from "../../src/platform/errors/index.ts";
import { buildEnvelope, type StoredEvent } from "../../src/platform/events/envelope.ts";

const DEFAULT_PROJECT = "start-lifecycle-work-test";

/**
 * Capture-style mock of MemoryService.appendEvent. Records every call
 * and returns a synthetic StoredEvent so the service's return shape can
 * be asserted without spinning up a real StorageAdapter.
 */
interface MemoryCall {
  readonly payload: Record<string, unknown>;
}

function makeMemoryMock(): {
  readonly service: Pick<MemoryService, "appendEvent">;
  readonly calls: MemoryCall[];
} {
  const calls: MemoryCall[] = [];
  const service: Pick<MemoryService, "appendEvent"> = {
    async appendEvent(payload): Promise<StoredEvent> {
      calls.push({ payload });
      return buildEnvelope(payload);
    },
  };
  return { service, calls };
}

interface LedgerTasksCall {
  readonly input: Record<string, unknown>;
}

function makeLedgerTasksMock(): {
  readonly service: Pick<FrontDoorLedgerTasksService, "createTaskFromPlanningLedger">;
  readonly calls: LedgerTasksCall[];
} {
  const calls: LedgerTasksCall[] = [];
  const service: Pick<
    FrontDoorLedgerTasksService,
    "createTaskFromPlanningLedger"
  > = {
    async createTaskFromPlanningLedger(input): Promise<Record<string, unknown>> {
      // Cast through unknown because the real input type is interface-shaped;
      // tests only need to read fields, not construct a full instance.
      calls.push({ input: input as unknown as Record<string, unknown> });
      return {
        front_door_action: "create_task_from_planning_ledger",
        item_id: (input as Record<string, unknown>).itemId,
        ledger_id: (input as Record<string, unknown>).ledgerId,
        ledger_link_event: { event_id: "synthetic-link-event-id" },
        ledger_link_type: "task",
        ledger_revision: 2,
        task_event: { event_id: "synthetic-task-event-id" },
        task_id: (input as Record<string, unknown>).taskId,
        task_team_state: { task_id: (input as Record<string, unknown>).taskId },
      };
    },
  };
  return { service, calls };
}

function build(): {
  readonly memoryMock: ReturnType<typeof makeMemoryMock>;
  readonly ledgerMock: ReturnType<typeof makeLedgerTasksMock>;
  readonly service: FrontDoorStartLifecycleWorkService;
} {
  const memoryMock = makeMemoryMock();
  const ledgerMock = makeLedgerTasksMock();
  // Reads the ledger's current revision when compensating a failed task
  // creation. Revision 1 is what ledger_create wrote, so the default abandon
  // revision is 2 unless step two got further.
  const planningLedgersMock = {
    async getPlanningLedger() {
      return { currentRevision: 1, ledgerId: "ledger-x", status: "open" };
    },
  };
  const service = new FrontDoorStartLifecycleWorkService(
    memoryMock.service as MemoryService,
    ledgerMock.service as FrontDoorLedgerTasksService,
    planningLedgersMock as unknown as PlanningLedgersService,
  );
  return { memoryMock, ledgerMock, planningLedgersMock, service };
}

describe("FrontDoorStartLifecycleWorkService.startLifecycleWork", () => {
  test("happy path: ledger_create then create_task_from_planning_ledger, in that order, with all params threaded", async () => {
    const { memoryMock, ledgerMock, service } = build();

    const result = await service.startLifecycleWork({
      assignedTo: "worker-impl",
      decisionRef: "AUTO1-decision",
      description: "Add a helper that paginates worker session events.",
      evidenceRequired: ["changed_files", "test_output"],
      implementationTaskId: "lifecycle-impl-fixed",
      ledgerId: "lifecycle-fixed",
      project: "ai-team",
      reviewerHint: "reviewer-bot",
      source: "claude-desktop-local",
    });

    // 1. memoryService.appendEvent called exactly once with type=ledger_create
    expect(memoryMock.calls).toHaveLength(1);
    const ledgerCreate = memoryMock.calls[0]!.payload;
    expect(ledgerCreate.type).toBe("ledger_create");
    expect(ledgerCreate.project).toBe("ai-team");
    expect(ledgerCreate.source).toBe("claude-desktop-local");
    const ledgerCreateContext = ledgerCreate.context as Record<string, unknown>;
    expect(ledgerCreateContext.ledger_id).toBe("lifecycle-fixed");
    expect(ledgerCreateContext.ledger_status).toBe("open");
    expect(ledgerCreateContext.revision).toBe(1);
    const items = ledgerCreateContext.items as readonly Record<string, unknown>[];
    expect(items).toHaveLength(1);
    expect(items[0]!.item_id).toBe("implementation");
    expect(items[0]!.status).toBe("open");
    expect(items[0]!.summary).toBe("Add a helper that paginates worker session events.");

    // 2. ledgerTasksService.createTaskFromPlanningLedger called exactly once after ledger_create
    expect(ledgerMock.calls).toHaveLength(1);
    const ledgerTasksInput = ledgerMock.calls[0]!.input;
    expect(ledgerTasksInput.assignedTo).toBe("worker-impl");
    expect(ledgerTasksInput.decisionRef).toBe("AUTO1-decision");
    expect(ledgerTasksInput.itemId).toBe("implementation");
    expect(ledgerTasksInput.ledgerId).toBe("lifecycle-fixed");
    expect(ledgerTasksInput.phase).toBe("implementation");
    expect(ledgerTasksInput.project).toBe("ai-team");
    expect(ledgerTasksInput.requiredEvidence).toEqual(["changed_files", "test_output"]);
    expect(ledgerTasksInput.source).toBe("claude-desktop-local");
    expect(ledgerTasksInput.summary).toBe("Add a helper that paginates worker session events.");
    expect(ledgerTasksInput.taskId).toBe("lifecycle-impl-fixed");

    // reviewer_hint is threaded into both task context and ledger-link content,
    // but NOT as a pre-spawned review task.
    expect(ledgerTasksInput.content).toContain("reviewer_hint=reviewer-bot");
    expect(ledgerTasksInput.reviewerHint).toBe("reviewer-bot");

    // 3. Return envelope shape
    expect(result.front_door_action).toBe("start_lifecycle_work");
    expect(result.ledger_id).toBe("lifecycle-fixed");
    expect(result.implementation_task_id).toBe("lifecycle-impl-fixed");
    expect(result.project).toBe("ai-team");
    expect(result.ledger_create_event).toBeTruthy();
    expect(result.implementation_task_event).toBeTruthy();
    expect(result.ledger_link_event).toBeTruthy();
    expect(result.task_team_state).toBeTruthy();
  });

  test("minimal required params: requires project, omits assignedTo/decisionRef/reviewerHint, mints fresh ledger_id and task_id, omits required_evidence", async () => {
    const { memoryMock, ledgerMock, service } = build();

    const result = await service.startLifecycleWork({
      description: "Investigate the empty-state on the projects page.",
      project: "ai-team",
      source: "claude-desktop-local",
    });

    expect(memoryMock.calls).toHaveLength(1);
    expect(ledgerMock.calls).toHaveLength(1);

    // Minted IDs match the documented prefix shape from start-lifecycle-work.ts
    expect(result.ledger_id).toMatch(/^lifecycle-[a-z0-9]{8}$/);
    expect(result.implementation_task_id).toMatch(/^lifecycle-impl-[a-z0-9]{8}$/);
    // The implementation_task_id suffix is derived from the ledger_id suffix
    const ledgerSuffix = result.ledger_id.slice("lifecycle-".length);
    expect(result.implementation_task_id).toBe(`lifecycle-impl-${ledgerSuffix}`);

    // No assignedTo / decisionRef / requiredEvidence threaded through
    const ledgerTasksInput = ledgerMock.calls[0]!.input;
    expect(ledgerTasksInput.assignedTo).toBeUndefined();
    expect(ledgerTasksInput.decisionRef).toBeUndefined();
    expect(ledgerTasksInput.requiredEvidence).toBeUndefined();

    // Without reviewer_hint, the content annotation is undefined (so the primitive picks its default)
    expect(ledgerTasksInput.content).toBeUndefined();

    expect(result.project).toBe("ai-team");
    expect(ledgerTasksInput.project).toBe("ai-team");
  });

  test("evidence_required forwards to required_evidence on the implementation task creation primitive", async () => {
    const { ledgerMock, service } = build();

    await service.startLifecycleWork({
      description: "Add ratelimit tests.",
      evidenceRequired: ["test_output", "rate_limit_log_excerpt"],
      project: "ai-team",
      source: "claude-desktop-local",
    });

    const ledgerTasksInput = ledgerMock.calls[0]!.input;
    expect(ledgerTasksInput.requiredEvidence).toEqual(["test_output", "rate_limit_log_excerpt"]);
  });

  test("fresh-repo lifecycle work forwards task type and workspace intent", async () => {
    const { ledgerMock, service } = build();

    const workspaceIntent = {
      forbidden_paths: ["/repo/datacore-platform"],
      kind: "new_repo",
      target_github_repo: "owner/tiny-demo",
      target_repo_path: "/repo/tiny-demo",
    };

    await service.startLifecycleWork({
      description: "Create the tiny demo app.",
      project: "ai-team",
      source: "claude-desktop-local",
      taskType: WORKSPACE_TASK_TYPE.newRepo,
      workspaceIntent,
    });

    const ledgerTasksInput = ledgerMock.calls[0]!.input;
    expect(ledgerTasksInput.taskType).toBe(WORKSPACE_TASK_TYPE.newRepo);
    expect(ledgerTasksInput.workspaceIntent).toBe(workspaceIntent);
  });

  test("minimal response mode forwards compact team-state mode and omits event content/context", async () => {
    const { memoryMock, ledgerMock, service } = build();

    const result = await service.startLifecycleWork({
      description: "Reduce lifecycle bootstrap response size.",
      implementationTaskId: "lifecycle-impl-minimal",
      ledgerId: "lifecycle-minimal",
      project: "ai-team",
      responseMode: "minimal",
      source: "claude-desktop-local",
    });

    expect(ledgerMock.calls[0]?.input.responseMode).toBe("minimal");
    expect(result.ledger_create_event).toEqual({
      event_id: expect.any(String),
      project: "ai-team",
      source: "claude-desktop-local",
      timestamp: expect.any(String),
      type: "ledger_create",
    });
    expect(result.implementation_task_event).toEqual({ event_id: "synthetic-task-event-id" });
    expect(result.ledger_link_event).toEqual({ event_id: "synthetic-link-event-id" });
    expect(memoryMock.calls).toHaveLength(1);
  });

  test("validation: missing description throws DatacoreError with field='description'", async () => {
    const { service } = build();

    let caught: unknown;
    try {
      await service.startLifecycleWork({
        description: "",
        project: "ai-team",
        source: "claude-desktop-local",
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeDefined();
    expect(isDatacoreError(caught)).toBe(true);
    expect((caught as Error).message).toContain("description");
  });

  test("validation: whitespace-only description throws", async () => {
    const { service } = build();

    let caught: unknown;
    try {
      await service.startLifecycleWork({
        description: "   ",
        project: "ai-team",
        source: "claude-desktop-local",
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeDefined();
    expect(isDatacoreError(caught)).toBe(true);
    expect((caught as Error).message).toContain("description");
  });

  test("validation: missing source throws DatacoreError with field='source'", async () => {
    const { service } = build();

    let caught: unknown;
    try {
      await service.startLifecycleWork({
        description: "Add a thing.",
        project: "ai-team",
        source: "",
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeDefined();
    expect(isDatacoreError(caught)).toBe(true);
    expect((caught as Error).message).toContain("source");
  });

  test("validation fails fast — neither memoryService nor ledgerTasksService is called on bad input", async () => {
    const { memoryMock, ledgerMock, service } = build();

    let caught: unknown;
    try {
      await service.startLifecycleWork({
        description: "",
        project: "ai-team",
        source: "claude-desktop-local",
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeDefined();

    expect(memoryMock.calls).toHaveLength(0);
    expect(ledgerMock.calls).toHaveLength(0);
  });

  test("validation: missing project throws DatacoreError with field='project'", async () => {
    const { service } = build();

    let caught: unknown;
    try {
      await service.startLifecycleWork({
        description: "Add a thing.",
        project: "",
        source: "claude-desktop-local",
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeDefined();
    expect(isDatacoreError(caught)).toBe(true);
    expect((caught as Error).message).toContain("project");
  });

  test("explicit empty-string ledgerId / implementationTaskId fall back to minted defaults (trimmed-empty check)", async () => {
    const { service } = build();

    const result = await service.startLifecycleWork({
      description: "Add a thing.",
      implementationTaskId: "   ",
      ledgerId: "",
      project: "ai-team",
      source: "claude-desktop-local",
    });

    expect(result.ledger_id).toMatch(/^lifecycle-[a-z0-9]{8}$/);
    expect(result.implementation_task_id).toMatch(/^lifecycle-impl-[a-z0-9]{8}$/);
  });

  test("task-creation failure abandons the orphaned ledger and says the task was not persisted", async () => {
    // Round 5: the decision-readiness gate correctly refused, but step one had
    // already committed the ledger, so an open ledger with an unlinked item
    // survived while no task existed. The refusal then described the attempted
    // task -- including status "created", a legitimate LifecycleStatus enum value
    // -- which reads as confirmation, and an operator linked a decision to an id
    // that had never been written.
    const memoryMock = makeMemoryMock();
    const gateRefusal = new ConfigurationError(
      "Implementation cannot start until Runtime can see a decision_ref.",
      422,
      {
        remediation_kind: "decision_readiness_required",
        status: "created",
        task_id: "lifecycle-impl-orphan",
      },
    );
    const service = new FrontDoorStartLifecycleWorkService(
      memoryMock.service as MemoryService,
      {
        async createTaskFromPlanningLedger() {
          throw gateRefusal;
        },
      } as unknown as FrontDoorLedgerTasksService,
      {
        async getPlanningLedger() {
          // ledger_create wrote revision 1 and step two never reached
          // ledger_link, so the abandon event must take revision 2.
          return {
            currentRevision: 1,
            items: [
              {
                itemId: "implementation",
                status: "open",
                summary: "Work that trips the readiness gate.",
              },
            ],
            ledgerId: "lifecycle-orphan",
            status: "open",
          };
        },
      } as unknown as PlanningLedgersService,
    );

    let thrown: unknown;
    try {
      await service.startLifecycleWork({
        description: "Work that trips the readiness gate.",
        implementationTaskId: "lifecycle-impl-orphan",
        ledgerId: "lifecycle-orphan",
        project: "proj",
        source: "claude-desktop",
      });
      throw new Error("Expected the readiness refusal to propagate.");
    } catch (error) {
      thrown = error;
    }

    // The refusal reaches the caller with its class, message and status intact.
    // Identity is deliberately NOT asserted: detail is readonly on DatacoreError,
    // so annotation returns a new error rather than mutating the original.
    if (!isDatacoreError(thrown)) throw new Error("Expected a Datacore error.");
    expect(thrown.errorClass).toBe(gateRefusal.errorClass);
    expect(thrown.message).toBe(gateRefusal.message);
    expect(thrown.status).toBe(gateRefusal.status);
    const detail = thrown.detail as Record<string, unknown>;

    // Presentation: no longer readable as confirmation that the task exists.
    expect(detail.implementation_task_persisted).toBe(false);
    expect(detail.persistence_note).toContain("not persisted");
    expect(detail.planning_ledger_abandoned).toBe(true);
    // The gate's own remediation is preserved, not overwritten.
    expect(detail.remediation_kind).toBe("decision_readiness_required");

    // Compensation: the ledger was closed rather than left open, at the revision
    // read from the projection rather than an assumed one.
    const closes = memoryMock.calls
      .map((call) => call.payload as Record<string, unknown>)
      .filter((payload) => payload.type === "ledger_close");
    expect(closes).toHaveLength(1);
    const closeContext = closes[0]?.context as Record<string, unknown>;
    expect(closeContext.ledger_id).toBe("lifecycle-orphan");
    expect(closeContext.ledger_status).toBe("abandoned");
    expect(closeContext.revision).toBe(2);
  });

  test("a failed compensation does not mask the original error", async () => {
    // The caller needs the refusal, not a cleanup error. An un-abandoned ledger is
    // still visible in the projection, so losing the original failure would be the
    // worse outcome.
    const memoryMock = makeMemoryMock();
    const original = new ConfigurationError("Storage unavailable.", 503, {});
    const service = new FrontDoorStartLifecycleWorkService(
      memoryMock.service as MemoryService,
      {
        async createTaskFromPlanningLedger() {
          throw original;
        },
      } as unknown as FrontDoorLedgerTasksService,
      {
        async getPlanningLedger() {
          throw new Error("projection read also failed");
        },
      } as unknown as PlanningLedgersService,
    );

    let thrown: unknown;
    try {
      await service.startLifecycleWork({
        description: "Work that fails mid-step-two.",
        ledgerId: "lifecycle-unabandonable",
        project: "proj",
        source: "claude-desktop",
      });
      throw new Error("Expected the original failure to propagate.");
    } catch (error) {
      thrown = error;
    }

    if (!isDatacoreError(thrown)) throw new Error("Expected a Datacore error.");
    expect(thrown.errorClass).toBe(original.errorClass);
    expect(thrown.message).toBe(original.message);
    expect(thrown.status).toBe(original.status);
    const detail = thrown.detail as Record<string, unknown>;
    expect(detail.implementation_task_persisted).toBe(false);
    expect(detail.planning_ledger_abandoned).toBe(false);
    expect(detail.persistence_note).toContain("close it manually");
    expect(
      memoryMock.calls
        .map((call) => call.payload as Record<string, unknown>)
        .filter((payload) => payload.type === "ledger_close"),
    ).toHaveLength(0);
  });

  test("a3 invariant non-regression: this service does NOT create a phase=review task", async () => {
    const { ledgerMock, service } = build();

    await service.startLifecycleWork({
      description: "Some implementation work that will eventually need a review.",
      project: "ai-team",
      reviewerHint: "reviewer-bot",
      source: "claude-desktop-local",
    });

    // The composed call uses phase=implementation, not phase=review.
    // This anchors the A3 ownership rule in a unit test: reviewer_hint
    // is recorded as implementation-task routing context, never as a
    // pre-spawned review task.
    const ledgerTasksInput = ledgerMock.calls[0]!.input;
    expect(ledgerTasksInput.phase).toBe("implementation");
    expect(ledgerTasksInput.phase).not.toBe("review");
    expect(ledgerTasksInput.reviewerHint).toBe("reviewer-bot");
    expect(ledgerTasksInput.reviewFor).toBeUndefined();
    expect(ledgerTasksInput.reworkOf).toBeUndefined();
  });
});
