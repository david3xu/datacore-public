// Tests external task-append guards and task-context guard regressions.
import { describe, expect, test } from "bun:test";
import { MemoryService } from "../../src/features/memory/service.ts";
import {
  buildExternalTaskEventGuard,
  buildTaskStatusRegressionInvariant,
} from "../../src/app/runtime.ts";
import { isDatacoreError } from "../../src/platform/errors/index.ts";
import { buildEnvelope, type EventContext } from "../../src/platform/events/envelope.ts";
import { DEFAULT_PROJECT, createServices } from "./tasks-lifecycle-fixtures.ts";
import type { TasksService } from "../../src/features/tasks/service.ts";

// runs buildExternalTaskEventGuard -- the same checks start_task, update_task
// and record_review_verdict apply. These tests wire the REAL MemoryService
// with the REAL production invariant and guard. Each former bypass is refused;
// the controls show valid external writes still land and that internal
// appendEvent (TasksService, legacy import) is not put through the guard.
describe("append path task guards (0b.1)", () => {
  function createAppendPath(options: Parameters<typeof createServices>[0] = {}) {
    const services = createServices(options);
    const memory = new MemoryService(
      services.storage,
      // The search adapter is unused by appendEvent.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      undefined as any,
    );
    memory.setEventInvariant(buildTaskStatusRegressionInvariant(services.rawTasks));
    memory.setExternalEventGuard(buildExternalTaskEventGuard(services.rawTasks));
    return { ...services, memory };
  }

  function expectGuardRefusal(thrown: unknown): void {
    expect(isDatacoreError(thrown)).toBe(true);
    if (isDatacoreError(thrown)) expect(thrown.status).toBe(422);
  }

  async function startImplementation(
    tasks: TasksService,
    taskId: string,
  ): Promise<void> {
    const decisionTaskId = `${taskId}-decision`;
    await tasks.startTask({
      context: { phase: "decision" } satisfies EventContext,
      source: "claude-code",
      summary: "Approved design",
      taskId: decisionTaskId,
    });
    await tasks.startTask({
      context: { parent_task_id: decisionTaskId, phase: "implementation" } satisfies EventContext,
      source: "claude-code",
      summary: "Implementation",
      taskId,
    });
  }

  async function captureError(action: () => Promise<unknown>): Promise<unknown> {
    try {
      await action();
    } catch (error) {
      return error;
    }
    return undefined;
  }

  test("the production invariant refuses a task_update regression (guard present)", async () => {
    const { memory, tasks } = createAppendPath();
    const taskId = "append-guard-update-regression";
    await startImplementation(tasks, taskId);
    await tasks.updateTask({ content: "Claimed.", source: "codex", status: "in_progress", taskId });

    const thrown = await captureError(() => memory.appendEvent({
      content: "Regress in_progress to assigned.",
      context: { phase: "implementation", status: "assigned", task_id: taskId },
      project: DEFAULT_PROJECT,
      source: "codex",
      type: "task_update",
    }));

    expect(isDatacoreError(thrown)).toBe(true);
    if (isDatacoreError(thrown)) expect(thrown.status).toBe(422);
  });

  test("external task_start cannot move an in_progress task back to created", async () => {
    const { memory, tasks } = createAppendPath();
    const taskId = "append-guard-start-regression";
    await startImplementation(tasks, taskId);
    await tasks.updateTask({ content: "Claimed.", source: "codex", status: "in_progress", taskId });

    const refusedThroughService = await captureError(() => tasks.startTask({
      context: { parent_task_id: `${taskId}-decision`, phase: "implementation" } satisfies EventContext,
      source: "claude-code",
      summary: "Restart",
      taskId,
    }));
    expect(isDatacoreError(refusedThroughService)).toBe(true);

    expectGuardRefusal(await captureError(() => memory.appendExternalEvent({
      content: "Restart the task.",
      context: { parent_task_id: `${taskId}-decision`, phase: "implementation", status: "created", task_id: taskId },
      project: DEFAULT_PROJECT,
      source: "claude-code",
      type: "task_start",
    })));
  });

  test("external task_start cannot create an implementation task with no decision link", async () => {
    const { memory, tasks } = createAppendPath();
    const taskId = "append-guard-readiness";

    const refusedThroughService = await captureError(() => tasks.startTask({
      context: { phase: "implementation" } satisfies EventContext,
      source: "claude-code",
      summary: "Implementation without a design link",
      taskId,
    }));
    expect(isDatacoreError(refusedThroughService)).toBe(true);

    expectGuardRefusal(await captureError(() => memory.appendExternalEvent({
      content: "Implementation without a design link",
      context: { phase: "implementation", status: "created", task_id: taskId },
      project: DEFAULT_PROJECT,
      source: "claude-code",
      type: "task_start",
    })));
  });

  test("external task_complete cannot complete a review task without a verdict", async () => {
    const { memory, tasks } = createAppendPath();
    const implementationId = "append-guard-review-target";
    const reviewId = "append-guard-review";
    await startImplementation(tasks, implementationId);
    await tasks.startTask({
      context: { phase: "review", review_for: implementationId } satisfies EventContext,
      source: "claude-code",
      summary: "Review the implementation",
      taskId: reviewId,
    });

    const refusedThroughService = await captureError(() => tasks.updateTask({
      content: "Done reviewing.",
      source: "codex-review",
      status: "completed",
      taskId: reviewId,
    }));
    expect(isDatacoreError(refusedThroughService)).toBe(true);

    expectGuardRefusal(await captureError(() => memory.appendExternalEvent({
      content: "Done reviewing.",
      context: { phase: "review", review_for: implementationId, status: "completed", task_id: reviewId },
      project: DEFAULT_PROJECT,
      source: "codex-review",
      type: "task_complete",
    })));
  });

  test("external lifecycle event status must match its event type", async () => {
    const { memory, tasks } = createAppendPath();
    const cases = [
      { eventType: "task_complete", expectedStatus: "completed", status: "blocked" },
      { eventType: "task_block", expectedStatus: "blocked", status: "completed" },
      { eventType: "task_fail", expectedStatus: "failed", status: "blocked" },
    ] as const;

    for (const [index, item] of cases.entries()) {
      const taskId = `append-guard-lifecycle-status-${index}`;
      await tasks.startTask({
        source: "bootstrap",
        summary: "Task for lifecycle status validation",
        taskId,
      });
      const thrown = await captureError(() => memory.appendExternalEvent({
        content: "Lifecycle status does not match event type.",
        context: { status: item.status, task_id: taskId },
        project: DEFAULT_PROJECT,
        source: "worker",
        type: item.eventType,
      }));

      expect(isDatacoreError(thrown)).toBe(true);
      if (isDatacoreError(thrown)) {
        expect(thrown.status).toBe(422);
        expect(thrown.message).toBe("Task lifecycle event status must match its event type.");
        expect(thrown.detail).toEqual({
          event_type: item.eventType,
          expected_status: item.expectedStatus,
          parameter: "context.status",
          status: item.status,
        });
      }
    }
  });

  test("external task_complete cannot complete a close task without a linked lesson", async () => {
    const { memory, tasks } = createAppendPath();
    const taskId = "append-guard-close";
    await tasks.startTask({
      context: { phase: "close" } satisfies EventContext,
      source: "claude-code",
      summary: "Close out the work",
      taskId,
    });

    const refusedThroughService = await captureError(() => tasks.updateTask({
      content: "Closed.",
      source: "claude-code",
      status: "completed",
      taskId,
    }));
    expect(isDatacoreError(refusedThroughService)).toBe(true);

    expectGuardRefusal(await captureError(() => memory.appendExternalEvent({
      content: "Closed.",
      context: { phase: "close", status: "completed", task_id: taskId },
      project: DEFAULT_PROJECT,
      source: "claude-code",
      type: "task_complete",
    })));
  });

  test("external task_review_verdict cannot target a task that is not a review task", async () => {
    const { memory, tasks } = createAppendPath();
    const implementationId = "append-guard-verdict-target";
    await startImplementation(tasks, implementationId);

    const refusedThroughService = await captureError(() => tasks.recordTaskReviewVerdict({
      content: "Approved.",
      source: "codex-review",
      taskId: implementationId,
      verdict: "approved",
    }));
    expect(isDatacoreError(refusedThroughService)).toBe(true);

    expectGuardRefusal(await captureError(() => memory.appendExternalEvent({
      content: "Approved.",
      context: {
        phase: "review",
        review_for: implementationId,
        review_verdict: "approved",
        status: "created",
        summary: "Implementation",
        task_id: implementationId,
      },
      project: DEFAULT_PROJECT,
      source: "codex-review",
      type: "task_review_verdict",
    })));
  });

  test("control: a valid forward external task_update still lands", async () => {
    const { memory, tasks } = createAppendPath();
    const taskId = "append-guard-forward";
    await startImplementation(tasks, taskId);

    const accepted = await memory.appendExternalEvent({
      content: "Claimed through log_event.",
      context: { phase: "implementation", status: "in_progress", task_id: taskId },
      project: DEFAULT_PROJECT,
      source: "codex",
      type: "task_update",
    });
    expect(accepted.type).toBe("task_update");
  });

  test("control: an external task_update that names no status still lands", async () => {
    const { memory, tasks } = createAppendPath();
    const taskId = "append-guard-statusless";
    await startImplementation(tasks, taskId);

    const accepted = await memory.appendExternalEvent({
      content: "Progress note without a status change.",
      context: { task_id: taskId },
      project: DEFAULT_PROJECT,
      source: "codex",
      type: "task_update",
    });
    expect(accepted.type).toBe("task_update");
  });

  test("control: an external verdict against a review task still lands", async () => {
    const { memory, tasks } = createAppendPath();
    const implementationId = "append-guard-valid-verdict-target";
    const reviewId = "append-guard-valid-verdict";
    await startImplementation(tasks, implementationId);
    await tasks.startTask({
      context: { phase: "review", review_for: implementationId } satisfies EventContext,
      source: "claude-code",
      summary: "Review the implementation",
      taskId: reviewId,
    });

    const accepted = await memory.appendExternalEvent({
      content: "Approved.",
      context: {
        phase: "review",
        review_for: implementationId,
        review_verdict: "approved",
        status: "created",
        summary: "Review the implementation",
        task_id: reviewId,
      },
      project: DEFAULT_PROJECT,
      source: "codex-review",
      type: "task_review_verdict",
    });
    expect(accepted.type).toBe("task_review_verdict");
  });

  test("control: a non-task event through the external surface is not task-guarded", async () => {
    const { memory } = createAppendPath();

    const accepted = await memory.appendExternalEvent({
      content: "A plain note.",
      project: DEFAULT_PROJECT,
      source: "claude-code",
      type: "note",
    });
    expect(accepted.type).toBe("note");
  });

  test("control: internal appendEvent is not put through the external guard (legacy import path)", async () => {
    const { memory, tasks } = createAppendPath();
    const taskId = "append-guard-internal";
    await tasks.startTask({
      context: { phase: "close" } satisfies EventContext,
      source: "claude-code",
      summary: "Close out the work",
      taskId,
    });

    const accepted = await memory.appendEvent({
      content: "Closed by an internal writer.",
      context: { phase: "close", status: "completed", task_id: taskId },
      project: DEFAULT_PROJECT,
      source: "claude-code",
      type: "task_complete",
    });
    expect(accepted.type).toBe("task_complete");
  });

  for (const status of ["drifted", "unknown"] as const) {
    test(`the pre-append invariant blocks generic completion when Runtime source is ${status}`, async () => {
      const project = "runtime-current-source-append-gate";
      const { memory, tasks } = createAppendPath({
        defaultProject: project,
        runtimeCurrentSource: {
          diagnostic: `Runtime source status is ${status}.`,
          image: "datacore-runtime:test",
          status,
          version: "0.0.0-test",
        },
        runtimeCurrentSourceGateProjects: [project],
        taskEvidenceGateProjects: [],
      });
      const taskId = `append-current-source-${status}`;
      await tasks.startTask({
        project,
        source: "bootstrap",
        summary: "Current-source guarded task",
        taskId,
      });

      expectGuardRefusal(await captureError(() => memory.appendEvent({
        content: "Complete while Runtime is not current source.",
        // The event type itself asserts completion even if caller context lies.
        context: {
          status: status === "unknown" ? "blocked" : "completed",
          task_id: taskId,
        },
        project,
        source: "worker",
        type: "task_complete",
      })));
    });
  }

  test("the pre-append invariant accepts generic completion when Runtime source is current", async () => {
    const project = "runtime-current-source-append-gate";
    const { memory, tasks } = createAppendPath({
      defaultProject: project,
      runtimeCurrentSource: {
        image: "datacore-runtime:test-current",
        status: "current-source",
        version: "0.0.0-test",
      },
      runtimeCurrentSourceGateProjects: [project],
      taskEvidenceGateProjects: [],
    });
    const taskId = "append-current-source-current";
    await tasks.startTask({
      project,
      source: "bootstrap",
      summary: "Current-source guarded task",
      taskId,
    });

    const accepted = await memory.appendEvent({
      content: "Complete on current Runtime source.",
      context: { status: "completed", task_id: taskId },
      project,
      source: "worker",
      type: "task_complete",
    });

    expect(accepted.type).toBe("task_complete");
  });
});

// Regression (found 2026-09-25, Stage 2): the Coordinator's watchdogs fork a
// retry task and retire the original (services/coordinator/src/features/
// escalation/retry-fork.ts), and the escalation watchdog acts on a worker's
// escalation signal. Every key they write must be accepted by the task-context
// schema, whose additionalProperties is false. The test-support mock reads
// that same schema for its root-key check, so these accepted payloads stay in sync.
describe("watchdog retry and escalation context keys", () => {
  test("a retry fork, its retirement of the original, and an escalation signal are accepted", async () => {
    const { tasks } = createServices();
    const originalId = "watchdog-original";
    const retryId = `${originalId}-retry-1`;
    await tasks.startTask({
      context: { decision_ref: "decision-watchdog", phase: "implementation" } satisfies EventContext,
      source: "claude-code",
      summary: "Original task",
      taskId: originalId,
    });
    await tasks.updateTask({ content: "Claimed.", source: "codex", status: "in_progress", taskId: originalId });

    // The worker's escalation signal (Lever B): blocked, asking for a stronger tier.
    await tasks.updateTask({
      content: "Capability ceiling reached; escalating.",
      context: { escalation_requested: true, original_complexity: "routine" } as EventContext,
      source: "codex",
      status: "blocked",
      taskId: originalId,
    });

    // The escalation watchdog's fork (forkRetryTask with its extraContext).
    await tasks.startTask({
      context: {
        datacore_escalation_attempt: 1,
        datacore_escalation_reason: "capability_ceiling",
        datacore_escalation_requested_by_watchdog: true,
        datacore_escalation_worker_reason: "needs a stronger model",
        decision_ref: "decision-watchdog",
        phase: "implementation",
        retry_attempt: 1,
        retry_of: originalId,
        retry_reason: "worker requested capability escalation",
        retry_root: originalId,
        task_complexity: "complex",
      } as EventContext,
      source: "coordinator",
      summary: "Original task",
      taskId: retryId,
    });

    // The recovery watchdog's fork carries its own context.
    await tasks.startTask({
      context: {
        datacore_recovery_actual_failure_class: "project_workspace_mapping_missing",
        datacore_recovery_attempt: 1,
        datacore_recovery_expected_failure_class: "project_workspace_mapping_missing",
        datacore_recovery_requested_by_watchdog: true,
        decision_ref: "decision-watchdog",
        phase: "implementation",
        retry_attempt: 1,
        retry_of: "recovery-original",
        retry_reason: "operator-requested recovery from failure class project_workspace_mapping_missing",
        retry_root: "recovery-original",
      } as EventContext,
      source: "coordinator",
      summary: "Recovered task",
      taskId: "recovery-original-retry-1",
    });

    // ...and its retirement of the original.
    const retired = await tasks.updateTask({
      content: `Superseded by retry ${retryId}`,
      context: { superseded_by: retryId } as EventContext,
      source: "coordinator",
      status: "failed",
      taskId: originalId,
    });
    expect(retired.context?.status).toBe("failed");
  });
});

// Regression (found 2026-09-24, Stage 2): the decision-readiness and
// close-lesson guards read the phase from context.phase or the existing task.
// start_task and update_task also take a top-level `phase`, which
// buildTaskContext promotes into the stored context only after the guards
// run, so a top-level phase alone skipped both guards.
describe("guards honour a top-level phase", () => {
  test("startTask with only a top-level implementation phase and no link is refused", async () => {
    const { tasks } = createServices();
    let thrown: unknown;
    try {
      await tasks.startTask({
        phase: "implementation",
        source: "claude-code",
        summary: "Implementation with a top-level phase only",
        taskId: "readiness-top-level-phase",
      });
    } catch (error) {
      thrown = error;
    }
    expect(isDatacoreError(thrown)).toBe(true);
    if (isDatacoreError(thrown)) {
      expect(thrown.status).toBe(422);
      expect(thrown.message).toContain("link to prior design or decision work");
    }
  });

  test("updateTask completing with only a top-level close phase and no lesson is refused", async () => {
    const { tasks } = createServices();
    const taskId = "close-top-level-phase";
    await tasks.startTask({
      source: "claude-code",
      summary: "Task with no phase yet",
      taskId,
    });
    let thrown: unknown;
    try {
      await tasks.updateTask({
        content: "Closed.",
        phase: "close",
        source: "claude-code",
        status: "completed",
        taskId,
      });
    } catch (error) {
      thrown = error;
    }
    expect(isDatacoreError(thrown)).toBe(true);
    if (isDatacoreError(thrown)) expect(thrown.status).toBe(422);
  });

  test("updateTask completing with only a top-level review phase and no verdict is refused", async () => {
    const { tasks } = createServices();
    const taskId = "review-top-level-phase";
    await tasks.startTask({
      source: "claude-code",
      summary: "Task with no phase yet",
      taskId,
    });
    let thrown: unknown;
    try {
      await tasks.updateTask({
        content: "Reviewed.",
        // review_for satisfies the schema, so only the verdict guard can refuse.
        context: { review_for: "some-implementation" } satisfies EventContext,
        phase: "review",
        source: "codex-review",
        status: "completed",
        taskId,
      });
    } catch (error) {
      thrown = error;
    }
    expect(isDatacoreError(thrown)).toBe(true);
    if (isDatacoreError(thrown)) {
      expect(thrown.message).toBe("A review task cannot be completed without a review verdict.");
    }
  });
});
