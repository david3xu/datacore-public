import { describe, expect, test } from "bun:test";

import {
  buildDispatchPreflightFailedRationale,
  buildExecutorMissingRationale,
  buildLifecycleActionUnroutableRationale,
  buildRetryEscalatedRationale,
  buildRouteFailureRationale,
  buildWakeReadinessBlockedRationale,
  dispatchRationaleContext,
  runtimeWritebackRemediationForFailure,
} from "../../src/audit/rationale.ts";

describe("dispatch rationale helpers", () => {
  const task = {
    assignedTo: "codex-worker@gpt-6-luna",
    phase: "implementation",
    project: "demo-project",
    summary: "Implement dispatch rationale",
    taskId: "task-123",
    taskType: "feature",
  };

  test("maps wake-readiness failure into a structured rationale", () => {
    const rationale = buildWakeReadinessBlockedRationale(
      task,
      "Assigned worker is not registered in Datacore.",
    );

    expect(rationale).toEqual({
      code: "wake_readiness_blocked",
      detail: "Assigned worker is not registered in Datacore.",
      targetAgent: "codex-worker@gpt-6-luna",
      taskPhase: "implementation",
      taskType: "feature",
    });
    expect(dispatchRationaleContext(rationale)).toEqual({
      dispatch_rationale_code: "wake_readiness_blocked",
      dispatch_rationale_detail: "Assigned worker is not registered in Datacore.",
      dispatch_rationale_target_agent: "codex-worker@gpt-6-luna",
      dispatch_rationale_task_phase: "implementation",
      dispatch_rationale_task_type: "feature",
    });
  });

  test("maps route lookup failures to route_not_found or route_ambiguous", () => {
    const notFound = buildRouteFailureRationale(
      task,
      Object.assign(new Error("No executor profile matched task \"task-123\"."), {
        name: "RouteNotFoundError",
      }),
    );
    expect(notFound.code).toBe("route_not_found");

    const ambiguous = buildRouteFailureRationale(
      task,
      Object.assign(new Error("Task matched more than one executor profile."), {
        name: "AmbiguousRouteError",
      }),
    );
    expect(ambiguous.code).toBe("route_ambiguous");
  });

  test("maps lifecycle, retry, executor, and preflight failures into structured reasons", () => {
    expect(
      buildLifecycleActionUnroutableRationale(task, "Review requires the task phase to already be review."),
    ).toMatchObject({ code: "lifecycle_action_unroutable" });
    expect(
      buildRetryEscalatedRationale(task, "retry budget already escalated"),
    ).toMatchObject({ code: "retry_escalated" });
    expect(
      buildExecutorMissingRationale(task, {
        executorId: "exec-1",
        targetAgent: "codex-worker@gpt-6-luna",
      }),
    ).toEqual({
      code: "executor_missing",
      detail: 'Executor "exec-1" is not registered.',
      targetAgent: "codex-worker@gpt-6-luna",
      taskPhase: "implementation",
      taskType: "feature",
    });
    expect(
      buildDispatchPreflightFailedRationale(task, {
        targetAgent: "codex-worker@gpt-6-luna",
      }, "worker_mcp_target_mismatch"),
    ).toEqual({
      code: "dispatch_preflight_failed",
      detail: "worker_mcp_target_mismatch",
      targetAgent: "codex-worker@gpt-6-luna",
      taskPhase: "implementation",
      taskType: "feature",
    });
  });

  test("maps Runtime write-auth failures into operator remediation", () => {
    expect(
      runtimeWritebackRemediationForFailure({
        failureClass: "runtime_writeback_failed",
        failureDetail:
          "Runtime returned 403 for task update: Authenticated agent is not granted this MCP tool bundle action.",
        targetAgent: "claude-desktop-local",
      }),
    ).toEqual(
      expect.objectContaining({
        action_required: expect.stringContaining("write-capable identity"),
        failure_class: "runtime_writeback_failed",
        remediation_kind: "runtime_write_permission_required",
        target_agent: "claude-desktop-local",
      }),
    );

    expect(
      runtimeWritebackRemediationForFailure({
        failureClass: "executor_exit_nonzero",
        failureDetail: "TypeScript compile failed.",
      }),
    ).toBeUndefined();
  });
});
