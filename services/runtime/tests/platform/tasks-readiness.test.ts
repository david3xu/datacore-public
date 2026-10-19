// Tests task readiness, status progression, and lifecycle blockers.
import { describe, expect, test } from "bun:test";
import { MemoryService } from "../../src/features/memory/service.ts";
import { isDatacoreError } from "../../src/platform/errors/index.ts";
import { buildEnvelope, type EventContext, type StoredEvent } from "../../src/platform/events/envelope.ts";
import { buildTaskStatusRegressionInvariant } from "../../src/app/runtime.ts";
import {
  assertNoStatusRegression,
  isPastRunnableLane,
} from "../../src/features/tasks/task-lifecycle-guards.ts";
import { readLatestEscalationReason } from "../../src/features/tasks/readiness.ts";
import { readLifecycleStatus, readTaskId } from "../../src/features/tasks/parsing.ts";
import { TASK_EVIDENCE_GATE_CANARY_PROJECT } from "../../src/platform/config/index.ts";
import {
  DEFAULT_PROJECT,
  createServices,
  createWorkersService,
  expectDatacoreError,
} from "./tasks-lifecycle-fixtures.ts";
import type { TasksService } from "../../src/features/tasks/service.ts";

describe("task readiness and status progression", () => {
  test("unknown statuses are not classified as past the runnable lane", () => {
    expect(isPastRunnableLane(undefined)).toBe(false);
    expect(isPastRunnableLane("unknown-status")).toBe(false);
  });

  test("memory.compression work can start without top-level implementation phase", async () => {
    const { tasks } = createServices();

    const started = await tasks.startTask({
      context: {
        memory_compression: {
          event_ids: ["123e4567-e89b-12d3-a456-426614174010"],
          phase: "implementation",
          retrieval: "memory",
        },
        required_evidence: ["memory_compression_event"],
      } satisfies EventContext,
      source: "coordinator-agent",
      summary: "Compress memory observations",
      taskId: "memory-compress-test",
      taskType: "memory.compression",
    });

    expect(started.context?.task_type).toBe("memory.compression");
    expect(started.context?.memory_compression).toEqual({
      event_ids: ["123e4567-e89b-12d3-a456-426614174010"],
      phase: "implementation",
      retrieval: "memory",
    });
  });

  test("decision-readiness gate rejects runnable implementation work without linkage", async () => {
    const { tasks } = createServices();

    try {
      await tasks.startTask({
        context: {
          phase: "implementation",
        } satisfies EventContext,
        source: "claude-code",
        summary: "Implement without design linkage",
        taskId: "task-missing-decision-link",
      });
      throw new Error("Expected Datacore error.");
    } catch (error) {
      expect(isDatacoreError(error)).toBe(true);
      if (!isDatacoreError(error)) {
        throw error;
      }

      expect(error.status).toBe(422);
      expect(error.message).toBe(
        "Implementation tasks cannot become runnable until they link to prior design or decision work.",
      );
      expect(error.detail?.remediation).toEqual(
        expect.objectContaining({
          action_required:
            "Link implementation work to prior design or decision evidence before making it runnable.",
          remediation_kind: "decision_readiness_required",
        }),
      );
    }
  });

  test("ledger decision links do not satisfy implementation decision-readiness", async () => {
    const { storage, tasks } = createServices();

    storage.events.push(
      buildEnvelope(
        {
          content: "Ledger proposes a decision link, but task lifecycle still needs task-local linkage.",
          context: {
            ledger_id: "ledger-does-not-authorize-implementation",
            revision: 1,
            link: {
              item_id: "item-implementation",
              link_type: "decision",
              target_id: "ADR-ledger-only",
            },
          },
          project: DEFAULT_PROJECT,
          source: "front-door",
          type: "ledger_link",
        },
      ),
    );

    await expectDatacoreError(
      tasks.startTask({
        context: {
          phase: "implementation",
        } satisfies EventContext,
        source: "claude-code",
        summary: "Implementation cannot rely on ledger-only decision link",
        taskId: "task-ledger-decision-link-only",
      }),
      {
        status: 422,
        message:
          "Implementation tasks cannot become runnable until they link to prior design or decision work.",
      },
    );
  });

  test("decision-readiness gate accepts implementation work when decision_ref is present", async () => {
    const { tasks } = createServices();

    const started = await tasks.startTask({
      context: {
        decision_ref: "ADR-42",
        phase: "implementation",
      } satisfies EventContext,
      source: "claude-code",
      summary: "Implement with ADR linkage",
      taskId: "task-with-decision-ref",
    });

    expect(started.type).toBe("task_start");
    expect(started.context?.decision_ref).toBe("ADR-42");
  });

  test("decision-readiness gate accepts implementation work linked through depends_on", async () => {
    const { tasks } = createServices();
    const designTaskId = "task-linked-design";

    await tasks.startTask({
      context: {
        phase: "design",
      } satisfies EventContext,
      source: "claude-code",
      summary: "Design the slice",
      taskId: designTaskId,
    });

    const started = await tasks.startTask({
      context: {
        depends_on: [designTaskId],
        phase: "implementation",
      } satisfies EventContext,
      source: "claude-code",
      summary: "Implement from linked design",
      taskId: "task-linked-implementation",
    });

    expect(started.type).toBe("task_start");
    expect(started.context?.depends_on).toEqual([designTaskId]);
  });

  test("decision-readiness gate accepts implementation work linked through parent_task_id", async () => {
    const { tasks } = createServices();
    const decisionTaskId = "task-linked-decision";

    await tasks.startTask({
      context: {
        phase: "decision",
      } satisfies EventContext,
      source: "claude-code",
      summary: "Approve the slice design",
      taskId: decisionTaskId,
    });

    const started = await tasks.startTask({
      context: {
        parent_task_id: decisionTaskId,
        phase: "implementation",
      } satisfies EventContext,
      source: "claude-code",
      summary: "Implement under approved parent",
      taskId: "task-parent-linked-implementation",
    });

    expect(started.type).toBe("task_start");
    expect(started.context?.parent_task_id).toBe(decisionTaskId);
  });

  test("blocked implementation work surfaces blocker readiness alongside missing decision linkage", async () => {
    const { tasks } = createServices();
    const taskId = "task-blocked-implementation";
    const workerBundle = createWorkersService(
      {
        workers: [],
      },
      {
        contract: "launcher_session_best_effort_v1",
        workers: [],
      },
    );

    try {
      const blocked = await tasks.startTask({
        context: {
          phase: "implementation",
        } satisfies EventContext,
        source: "claude-code",
        status: "blocked",
        summary: "Blocked implementation seed",
        taskId,
      });

      expect(blocked.context?.status).toBe("blocked");

      const state = await tasks.getTaskTeamState(
        {
          project: DEFAULT_PROJECT,
          taskId,
        },
        workerBundle.workers,
      );
      expect(state.lifecycleReadiness).toEqual({
        blockers: [
          {
            category: "missing_decision_readiness",
            reason:
              "Implementation cannot start until Runtime can see a decision_ref or linked design/decision task.",
          },
          {
            category: "no_eligible_worker",
            reason: 'No registered workers advertise support for phase "implementation".',
          },
          {
            category: "task_blocked",
            reason:
              "Task is currently marked blocked and will not progress until it is released.",
          },
        ],
        ready: false,
        summary:
          "Implementation cannot start until Runtime can see a decision_ref or linked design/decision task.",
      });
    } finally {
      workerBundle.cleanup();
    }
  });

  // Regression: install-bug #5 (2026-06-01). A task_update with a
  // runnable-lane status (created, assigned, rework) applied to a task
  // whose projected status has already moved past the runnable lane
  // (in_progress, completed, blocked, failed) used to silently regress
  // the projected state. Combined with the Coordinator poller's
  // RUNNABLE_TASK_STATUSES = {created, assigned, rework} filter, this
  // produced unreachable stuck tasks. assertNoStatusRegression in
  // guards.ts now rejects the regression at write time so the bad
  // shape never lands in the event log.
  test("task_update cannot regress a blocked task back to a runnable status", async () => {
    const { tasks } = createServices();
    const taskId = "task-blocked-cannot-regress";

    await tasks.startTask({
      context: { phase: "implementation" } satisfies EventContext,
      source: "claude-code",
      status: "blocked",
      summary: "Blocked implementation seed",
      taskId,
    });

    await expectDatacoreError(
      tasks.updateTask({
        content: "Trying to revive a blocked task back to created.",
        source: "claude-code",
        status: "created",
        taskId,
      }),
      {
        status: 422,
        message: "Task status cannot regress from blocked back to created.",
      },
    );
  });

  // Regression: azure-smoke-e2e-loop-4-review-11 (2026-09-24). task_start for an
  // id that already existed was accepted and, on replay, reset a completed
  // review to `created`; the review auto-dispatcher re-issued it every cycle.
  test("task_start cannot reset a completed task back to created", async () => {
    const { tasks } = createServices();
    const taskId = "review-completed-cannot-restart";

    await tasks.startTask({
      project: "azure-smoke",
      source: "dcp2-coordinator",
      summary: "Review seed",
      taskId,
    });
    await tasks.updateTask({
      content: "Review finished.",
      project: "azure-smoke",
      source: "claude-code",
      status: "completed",
      taskId,
    });

    await expectDatacoreError(
      tasks.startTask({
        project: "azure-smoke",
        source: "dcp2-coordinator",
        summary: "Review seed, re-issued",
        taskId,
      }),
      {
        status: 422,
        message: "Task status cannot regress from completed back to created.",
      },
    );

    const view = (await tasks.listTasks({ project: "azure-smoke", status: "all", taskId })).tasks.find((task) => task.taskId === taskId);
    expect(view?.status).toBe("completed");
  });

  test("task_start on an existing created task may still move it forward (legacy start_task)", async () => {
    // Legacy clients (admin/migration/legacy-bridge.ts) call start_task on an
    // existing task to mean "I am starting it"; that forward move stays allowed.
    const { tasks } = createServices();
    const taskId = "legacy-start-existing";

    await tasks.startTask({
      context: { phase: "review", review_for: "impl-legacy" } satisfies EventContext,
      source: "claude-code",
      summary: "Created by the front door",
      taskId,
    });
    await tasks.startTask({
      context: { phase: "review", review_for: "impl-legacy" } satisfies EventContext,
      source: "claude-code",
      status: "in_progress",
      summary: "Picked up by a legacy worker",
      taskId,
    });

    const view = (await tasks.listTasks({ status: "all", taskId })).tasks.find((task) => task.taskId === taskId);
    expect(view?.status).toBe("in_progress");
  });

  // Regression: azure-smoke-e2e-loop-4-review-11 (2026-09-24). A reviewer closed
  // its review with update_task(status: completed) -- and phase: "close" -- and
  // no verdict; the review counted as finished and another was created.
  test("a review task cannot be completed without a review verdict", async () => {
    const { tasks } = createServices();
    const taskId = "review-without-verdict";

    await tasks.startTask({
      context: { phase: "review", review_for: "impl-under-review" } satisfies EventContext,
      project: "azure-smoke",
      source: "dcp2-coordinator",
      summary: "Review impl-under-review",
      taskId,
    });

    await expectDatacoreError(
      tasks.updateTask({
        content: "Looked fine.",
        project: "azure-smoke",
        source: "codex-review@gpt-6-sol",
        status: "completed",
        taskId,
      }),
      { status: 422, message: "A review task cannot be completed without a review verdict." },
    );
  });

  test("relabelling the phase does not let a review complete without a verdict", async () => {
    const { tasks } = createServices();
    const taskId = "review-relabelled-close";

    await tasks.startTask({
      context: { phase: "review", review_for: "impl-under-review" } satisfies EventContext,
      project: "azure-smoke",
      source: "dcp2-coordinator",
      summary: "Review impl-under-review",
      taskId,
    });

    await expectDatacoreError(
      tasks.updateTask({
        content: "Verified the scoped artifact; no file changes were required.",
        context: { phase: "close" } satisfies EventContext,
        project: "azure-smoke",
        source: "codex-review@gpt-6-sol",
        status: "completed",
        taskId,
      }),
      { status: 422, message: "A review task cannot be completed without a review verdict." },
    );

    const view = (await tasks.listTasks({ project: "azure-smoke", status: "all", taskId })).tasks.find((task) => task.taskId === taskId);
    expect(view?.status).toBe("created");
  });

  test("task_update cannot regress an in_progress task back to assigned", async () => {
    const { tasks } = createServices();
    const decisionTaskId = "task-decision-anchor";
    const taskId = "task-in-progress-cannot-regress";

    // Decision anchor so the implementation task is shape-ready.
    await tasks.startTask({
      context: { phase: "decision" } satisfies EventContext,
      source: "claude-code",
      summary: "Approved",
      taskId: decisionTaskId,
    });

    await tasks.startTask({
      context: {
        parent_task_id: decisionTaskId,
        phase: "implementation",
      } satisfies EventContext,
      source: "claude-code",
      summary: "Implementation under approved decision",
      taskId,
    });

    // Move forward to in_progress legitimately.
    await tasks.updateTask({
      content: "Worker has claimed the task.",
      source: "codex-worker@gpt-6-luna",
      status: "in_progress",
      taskId,
    });

    // The mirror of the bug from the 2026-06-01 lifecycle test: an
    // operator tries to "clear" the in_progress state by writing
    // task_update(status=assigned). Must fail at write time.
    await expectDatacoreError(
      tasks.updateTask({
        content: "Trying to clear in_progress.",
        source: "claude-code",
        status: "assigned",
        taskId,
      }),
      {
        status: 422,
        message: "Task status cannot regress from in_progress back to assigned.",
      },
    );
  });

  test("task_update can still advance forward from in_progress to completed", async () => {
    const { tasks } = createServices();
    const decisionTaskId = "task-decision-anchor-forward";
    const taskId = "task-forward-completion";

    await tasks.startTask({
      context: { phase: "decision" } satisfies EventContext,
      source: "claude-code",
      summary: "Approved",
      taskId: decisionTaskId,
    });

    await tasks.startTask({
      context: {
        parent_task_id: decisionTaskId,
        phase: "implementation",
      } satisfies EventContext,
      source: "claude-code",
      summary: "Implementation that will complete cleanly",
      taskId,
    });

    await tasks.updateTask({
      content: "Worker has claimed the task.",
      source: "codex-worker@gpt-6-luna",
      status: "in_progress",
      taskId,
    });

    // Forward transition: in_progress → completed. Must succeed.
    const completed = await tasks.updateTask({
      content: "Implementation done.",
      source: "codex-worker@gpt-6-luna",
      status: "completed",
      taskId,
    });

    expect(completed.type).toBe("task_complete");
    expect(completed.context?.status).toBe("completed");
  });

  // Regression: install-bug #5 follow-up (2026-06-02). The original
  // install-bug #5 fix added assertNoStatusRegression to
  // TasksService.updateTask, but a smoke test on the deployed 0.1.28
  // image proved the guard was bypassed by the log_event MCP tool
  // and direct POST /api/v1/events writes — both reach storage
  // through MemoryService.appendEvent without going through
  // TasksService. This test exercises the storage-edge invariant
  // attached to MemoryService.appendEvent: even when an event arrives
  // through the log_event path (i.e. MemoryService.appendEvent
  // directly with NO TasksService.updateTask call), the regression
  // must still be rejected.
  test("MemoryService.appendEvent rejects task_update status regressions when the invariant is attached", async () => {
    const { rawTasks, storage, tasks } = createServices();
    const decisionTaskId = "task-decision-anchor-mem-bypass";
    const taskId = "task-mem-bypass-cannot-regress";

    // Stand up a real MemoryService over the same in-memory storage
    // so the test exercises the same buildEnvelope → invariant →
    // append codepath that production uses for log_event.
    const memory = new MemoryService(
      storage,
      // The search adapter is unused by appendEvent.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      undefined as any,
    );
    memory.setEventInvariant(async (event) => {
      if (event.type !== "task_update") return;
      const newStatus = readLifecycleStatus(event.context?.status);
      if (!newStatus) return;
      const inboundTaskId = readTaskId(event.context);
      if (!inboundTaskId) return;
      let existingTask;
      try {
        existingTask = await rawTasks.getTask(inboundTaskId, event.project);
      } catch {
        return;
      }
      assertNoStatusRegression(inboundTaskId, newStatus, existingTask);
    });

    // Setup: decision anchor + implementation task + worker claim.
    await tasks.startTask({
      context: { phase: "decision" } satisfies EventContext,
      source: "claude-code",
      summary: "Approved",
      taskId: decisionTaskId,
    });
    await tasks.startTask({
      context: {
        parent_task_id: decisionTaskId,
        phase: "implementation",
      } satisfies EventContext,
      source: "claude-code",
      summary: "Implementation that will move to in_progress",
      taskId,
    });
    await tasks.updateTask({
      content: "Worker has claimed the task.",
      source: "codex-worker@gpt-6-luna",
      status: "in_progress",
      taskId,
    });

    // Bypass attempt: this is the equivalent of log_event(type=task_update,
    // status=assigned) on an in_progress task. The original 0.1.28 fix
    // did NOT catch this because the path skips TasksService.updateTask.
    // The new MemoryService invariant must reject it.
    let thrown: unknown;
    try {
      await memory.appendEvent({
        content: "Bypass attempt via log_event-equivalent path: regress in_progress → assigned",
        context: {
          phase: "implementation",
          status: "assigned",
          task_id: taskId,
        },
        project: DEFAULT_PROJECT,
        source: "claude-desktop",
        type: "task_update",
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeDefined();
    expect(isDatacoreError(thrown)).toBe(true);
    if (isDatacoreError(thrown)) {
      expect(thrown.status).toBe(422);
      expect(thrown.message).toBe(
        "Task status cannot regress from in_progress back to assigned.",
      );
    }
  });

  // Companion positive case: when the invariant is attached, legitimate
  // forward transitions through MemoryService.appendEvent still succeed.
  // Catches an over-eager invariant that would block valid log_event
  // calls.
  test("MemoryService.appendEvent still accepts forward task_update transitions with the invariant attached", async () => {
    const { rawTasks, storage, tasks } = createServices();
    const decisionTaskId = "task-decision-anchor-mem-forward";
    const taskId = "task-mem-forward-completion";

    const memory = new MemoryService(
      storage,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      undefined as any,
    );
    memory.setEventInvariant(async (event) => {
      if (event.type !== "task_update") return;
      const newStatus = readLifecycleStatus(event.context?.status);
      if (!newStatus) return;
      const inboundTaskId = readTaskId(event.context);
      if (!inboundTaskId) return;
      let existingTask;
      try {
        existingTask = await rawTasks.getTask(inboundTaskId, event.project);
      } catch {
        return;
      }
      assertNoStatusRegression(inboundTaskId, newStatus, existingTask);
    });

    await tasks.startTask({
      context: { phase: "decision" } satisfies EventContext,
      source: "claude-code",
      summary: "Approved",
      taskId: decisionTaskId,
    });
    await tasks.startTask({
      context: {
        parent_task_id: decisionTaskId,
        phase: "implementation",
      } satisfies EventContext,
      source: "claude-code",
      summary: "Implementation that will progress through log_event",
      taskId,
    });

    // Forward via the log_event path: created → in_progress. Must succeed.
    const result = await memory.appendEvent({
      content: "Worker has claimed via log_event path.",
      context: {
        phase: "implementation",
        status: "in_progress",
        task_id: taskId,
      },
      project: DEFAULT_PROJECT,
      source: "codex-worker@gpt-6-luna",
      type: "task_update",
    });
    expect(result.type).toBe("task_update");
  });

  // Companion case: the invariant is a no-op for the first event of a
  // brand-new task (no existing projection). Otherwise log_event-based
  // task creation through MemoryService.appendEvent would be impossible.
  test("MemoryService.appendEvent invariant tolerates the first event for a brand-new task", async () => {
    const { rawTasks, storage } = createServices();

    const memory = new MemoryService(
      storage,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      undefined as any,
    );
    memory.setEventInvariant(async (event) => {
      if (event.type !== "task_update") return;
      const newStatus = readLifecycleStatus(event.context?.status);
      if (!newStatus) return;
      const inboundTaskId = readTaskId(event.context);
      if (!inboundTaskId) return;
      let existingTask;
      try {
        existingTask = await rawTasks.getTask(inboundTaskId, event.project);
      } catch {
        // First-event swallow.
        return;
      }
      assertNoStatusRegression(inboundTaskId, newStatus, existingTask);
    });

    // No prior task_start. The invariant must not throw — the existing
    // task lookup will 404 and the callback swallows it.
    const result = await memory.appendEvent({
      content: "First task event ever for this task id, arriving via log_event.",
      context: {
        phase: "implementation",
        status: "assigned",
        task_id: "task-first-event-via-log-event",
      },
      project: DEFAULT_PROJECT,
      source: "claude-desktop",
      type: "task_update",
    });
    expect(result.type).toBe("task_update");
  });

  test("ledger evidence and lesson links do not satisfy close gates", async () => {
    const { storage, tasks } = createServices();
    const taskId = "task-ledger-links-do-not-close";

    await tasks.startTask({
      context: {
        phase: "close",
        required_evidence: ["diff_link"],
      } satisfies EventContext,
      project: TASK_EVIDENCE_GATE_CANARY_PROJECT,
      source: "claude-code",
      summary: "Close cannot rely on ledger-only evidence links",
      taskId,
    });

    storage.events.push(
      buildEnvelope(
        {
          content: "Ledger links evidence and lesson, but task close gates still need task-local evidence and lesson events.",
          context: {
            ledger_id: "ledger-does-not-close-task",
            revision: 1,
            rationale: "Track close evidence in the ledger without bypassing Runtime close gates.",
            items: [
              {
                item_id: "item-close",
                linked_event_ids: ["123e4567-e89b-12d3-a456-426614174010"],
                status: "done",
                summary: "Collect close evidence",
              },
            ],
          },
          project: DEFAULT_PROJECT,
          source: "front-door",
          type: "ledger_revise",
        },
      ),
      buildEnvelope(
        {
          content: "Ledger points at a lesson event id, but does not create the lesson artifact.",
          context: {
            ledger_id: "ledger-does-not-close-task",
            revision: 2,
            link: {
              item_id: "item-close",
              link_type: "lesson",
              target_id: "123e4567-e89b-12d3-a456-426614174011",
            },
          },
          project: DEFAULT_PROJECT,
          source: "front-door",
          type: "ledger_link",
        },
      ),
    );

    await expectDatacoreError(
      tasks.updateTask({
        content: "Close from ledger links only.",
        project: TASK_EVIDENCE_GATE_CANARY_PROJECT,
        source: "claude-code",
        status: "completed",
        taskId,
      }),
      {
        status: 422,
        message: "Task cannot be completed until all required_evidence entries are present.",
      },
    );

    await expectDatacoreError(
      tasks.updateTask({
        content: "Close with evidence but no Runtime lesson event.",
        context: {
          evidence: ["diff_link"],
        } satisfies EventContext,
        project: TASK_EVIDENCE_GATE_CANARY_PROJECT,
        source: "claude-code",
        status: "completed",
        taskId,
      }),
      {
        status: 422,
        message: "Close tasks cannot be completed until a lesson event links to the task.",
      },
    );
  });

  test("close-phase team state surfaces missing required evidence as a lifecycle blocker", async () => {
    const { tasks } = createServices();
    const taskId = "task-close-missing-evidence";
    const workerBundle = createWorkersService(
      {
        workers: [],
      },
      {
        contract: "launcher_session_best_effort_v1",
        workers: [],
      },
    );

    try {
      await tasks.startTask({
        context: {
          decision_ref: "ADR-close-evidence",
          phase: "close",
          required_evidence: ["diff_link", "review_note"],
        } satisfies EventContext,
        source: "claude-code",
        summary: "Ready to close but still missing proof",
        taskId,
      });

      const state = await tasks.getTaskTeamState(
        {
          project: DEFAULT_PROJECT,
          taskId,
        },
        workerBundle.workers,
      );

      expect(state.lifecycleReadiness).toEqual({
        blockers: [
          {
            category: "missing_required_evidence",
            missingEvidence: ["diff_link", "review_note"],
            reason: "Task cannot close yet because required evidence is still missing.",
          },
          {
            category: "missing_lesson_capture",
            reason:
              "Task cannot close yet because no linked lesson event has been captured.",
          },
        ],
        ready: false,
        summary: "Task cannot close yet because required evidence is still missing.",
      });
      expect(state.wakeReadiness).toEqual({
        reason: "Front Door owns the close phase; worker dispatch is not required.",
        state: "ready",
      });
    } finally {
      workerBundle.cleanup();
    }
  });

  test("readLatestEscalationReason returns the most recent task_block escalation_reason", () => {
    const taskId = "task-escalation-helper";
    const events: StoredEvent[] = [
      buildEnvelope(
        {
          content: "earlier block, earlier reason",
          context: { task_id: taskId, escalation_reason: "older reason" },
          project: DEFAULT_PROJECT,
          source: "coordinator-main",
          type: "task_block",
        },
      ),
      buildEnvelope(
        {
          content: "later update without escalation reason",
          context: { task_id: taskId },
          project: DEFAULT_PROJECT,
          source: "coordinator-main",
          type: "task_update",
        },
      ),
      buildEnvelope(
        {
          content: "later block, newer reason",
          context: { task_id: taskId, escalation_reason: "newer reason" },
          project: DEFAULT_PROJECT,
          source: "coordinator-main",
          type: "task_block",
        },
      ),
    ];

    expect(readLatestEscalationReason(events)).toBe("newer reason");
  });

  test("readLatestEscalationReason returns undefined when most recent task_block has no escalation_reason", () => {
    const taskId = "task-escalation-helper-empty";
    const events: StoredEvent[] = [
      buildEnvelope(
        {
          content: "older block had a reason",
          context: { task_id: taskId, escalation_reason: "older reason" },
          project: DEFAULT_PROJECT,
          source: "coordinator-main",
          type: "task_block",
        },
      ),
      buildEnvelope(
        {
          content: "newer block has no reason",
          context: { task_id: taskId },
          project: DEFAULT_PROJECT,
          source: "human",
          type: "task_block",
        },
      ),
    ];

    expect(readLatestEscalationReason(events)).toBeUndefined();
  });

  test("readLatestEscalationReason returns undefined when no task_block event exists", () => {
    const taskId = "task-escalation-helper-none";
    const events: StoredEvent[] = [
      buildEnvelope(
        {
          content: "task started",
          context: { task_id: taskId, phase: "implementation", decision_ref: "ADR-1" },
          project: DEFAULT_PROJECT,
          source: "claude-desktop",
          type: "task_start",
        },
      ),
    ];

    expect(readLatestEscalationReason(events)).toBeUndefined();
  });

  test("blocked tasks surface coordinator escalation_reason in lifecycle_readiness", async () => {
    const { storage, tasks } = createServices();
    const taskId = "task-blocked-by-coordinator";
    const workerBundle = createWorkersService(
      { workers: [] },
      { contract: "launcher_session_best_effort_v1", workers: [] },
    );

    try {
      await tasks.startTask({
        context: {
          decision_ref: "ADR-coordinator-block",
          phase: "implementation",
        } satisfies EventContext,
        source: "claude-desktop",
        summary: "Will be blocked by Coordinator",
        taskId,
      });

      // Simulate Coordinator.blockTaskForEscalatedFailure writing a task_block
      // event with the structured escalation_reason in context.
      storage.events.push(
        buildEnvelope(
          {
            content: "Coordinator blocked task: no executor profile matches.",
            context: {
              escalation_reason:
                "No executor profile covers (project=runtime-lifecycle-test, phase=implementation, target_agent=worker-x).",
              phase: "implementation",
              status: "blocked",
              task_id: taskId,
            },
            project: DEFAULT_PROJECT,
            source: "coordinator-main",
            type: "task_block",
          },
          DEFAULT_PROJECT,
        ),
      );

      const state = await tasks.getTaskTeamState(
        { project: DEFAULT_PROJECT, taskId },
        workerBundle.workers,
      );

      const blocked = state.lifecycleReadiness.blockers.find(
        (entry) => entry.category === "task_blocked",
      );
      expect(blocked).toBeDefined();
      expect(blocked).toEqual({
        category: "task_blocked",
        escalationReason:
          "No executor profile covers (project=runtime-lifecycle-test, phase=implementation, target_agent=worker-x).",
        reason:
          "Task was blocked by Coordinator: No executor profile covers (project=runtime-lifecycle-test, phase=implementation, target_agent=worker-x).",
      });
    } finally {
      workerBundle.cleanup();
    }
  });

  test("blocked tasks without coordinator escalation_reason keep the generic blocker message", async () => {
    const { tasks } = createServices();
    const taskId = "task-blocked-by-human";
    const workerBundle = createWorkersService(
      { workers: [] },
      { contract: "launcher_session_best_effort_v1", workers: [] },
    );

    try {
      await tasks.startTask({
        context: {
          decision_ref: "ADR-human-block",
          phase: "implementation",
        } satisfies EventContext,
        source: "claude-desktop",
        status: "blocked",
        summary: "Human-marked block carries no escalation_reason",
        taskId,
      });

      const state = await tasks.getTaskTeamState(
        { project: DEFAULT_PROJECT, taskId },
        workerBundle.workers,
      );

      const blocked = state.lifecycleReadiness.blockers.find(
        (entry) => entry.category === "task_blocked",
      );
      expect(blocked).toEqual({
        category: "task_blocked",
        reason: "Task is currently marked blocked and will not progress until it is released.",
      });
    } finally {
      workerBundle.cleanup();
    }
  });
});
