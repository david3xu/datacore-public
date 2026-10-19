import { describe, expect, test } from "bun:test";

import type { TaskClaimer } from "../../src/claimer/service.js";
import type { TaskExecutionObserver } from "../../src/audit/observer.js";
import type { TaskRouter } from "../../src/router/service.js";
import type { TaskRetryStateReader } from "../../src/features/dispatch/retry-state.js";
import { prepareDispatchContext } from "../../src/features/dispatch/context.js";
import type { CoordinatorServiceOptions } from "../../src/features/dispatch/types.js";
import { mapRuntimeTask } from "../../src/features/dispatch/service.ts";
import type { RuntimeTask, RuntimeTaskClaim, RuntimeTaskTeamState } from "../../src/runtime/client.js";

const failedTaskId = "failed-worker-task";

function makeFailedTask(leaseId: string): RuntimeTask {
  return {
    assigned_to: "codex-worker@gpt-6-luna",
    created_at: "2026-10-06T12:00:00.000Z",
    event_count: 1,
    events: [{
      content: "Worker process exited before completing the task.",
      context: { lease_id: leaseId, work_id: failedTaskId },
      event_id: "failed-attempt-1",
      source: "dcp2-host-worker-bridge@azure-smoke",
      status: "in_progress",
      timestamp: "2026-10-06T12:00:01.000Z",
      type: "coordination_failed",
    }],
    phase: "implementation",
    project: "azure-smoke",
    status: "created",
    summary: "A worker failed before writing evidence.",
    task_id: failedTaskId,
    updated_at: "2026-10-06T12:00:00.000Z",
  };
}

function makeLeasedTeamState(leaseId: string): RuntimeTaskTeamState {
  const lease: RuntimeTaskClaim = {
    claimedAt: "2026-10-06T12:00:00.000Z",
    claimantAgentId: "dcp2-coordinator",
    expiresAt: "2026-10-06T12:15:00.000Z",
    leaseId,
    project: "azure-smoke",
    taskId: failedTaskId,
    workKind: "task",
  };
  return {
    currentAssignedTo: "codex-worker@gpt-6-luna",
    eligibleWorkers: [],
    lease,
    lifecycleReadiness: { blockers: [], ready: false, summary: "Worker evidence is pending." },
    phase: "implementation",
    project: "azure-smoke",
    status: "created",
    summary: "A worker failed before writing evidence.",
    taskId: failedTaskId,
    wakeReadiness: { reason: "The task has an active lease.", state: "leased" },
  };
}

async function prepareLeasedFailedTask(taskLeaseId: string, activeLeaseId: string) {
  const releasedLeases: RuntimeTaskClaim[] = [];
  const claimer = {
    getTaskTeamState: async () => makeLeasedTeamState(activeLeaseId),
    releaseClaim: async (lease: RuntimeTaskClaim) => {
      releasedLeases.push(lease);
      return { lease, outcome: "released" as const };
    },
  } as unknown as TaskClaimer;

  const result = await prepareDispatchContext({
    task: makeFailedTask(taskLeaseId),
    claimer,
    router: {} as TaskRouter,
    retryStateReader: {} as TaskRetryStateReader,
    observer: {} as TaskExecutionObserver,
    options: {} as CoordinatorServiceOptions,
  });
  return { releasedLeases, result };
}

describe("Coordinator dispatch task context", () => {
  test("releases a lease when its host-bridge dispatch failed", async () => {
    const { releasedLeases, result } = await prepareLeasedFailedTask("lease-1", "lease-1");

    expect(releasedLeases.map((lease) => lease.leaseId)).toEqual(["lease-1"]);
    expect(result).toBeUndefined();
  });

  test("does not release a newer lease for an older dispatch failure", async () => {
    const { releasedLeases, result } = await prepareLeasedFailedTask("old-lease", "active-lease");

    expect(releasedLeases).toEqual([]);
    expect(result).toBeUndefined();
  });

  test("preserves review linkage and workspace while dropping transient action request fields", () => {
    const task = mapRuntimeTask({
      assigned_to: "codex-review@gpt-6.1-sol",
      created_at: "2026-05-06T00:00:00.000Z",
      event_count: 2,
      events: [
        {
          content: "start review",
          context: {
            metadata: {
              workspace: "/repo/project-a",
            },
            phase: "review",
            review_for: "source-task-001",
            task_id: "review-task-001",
            task_type: "review",
          },
          event_id: "evt-1",
          status: "created",
          source: "claude-desktop-local",
          timestamp: "2026-05-06T00:00:00.000Z",
          type: "task_start",
        },
        {
          content: "delegate review",
          context: {
            action: "delegate",
            assigned_to: "codex-review@gpt-6.1-sol",
            requested_assigned_to: "codex-review@gpt-6.1-sol",
            status: "created",
            task_id: "review-task-001",
          },
          event_id: "evt-2",
          status: "created",
          source: "claude-desktop-local",
          timestamp: "2026-05-06T00:00:01.000Z",
          type: "task_action_request",
        },
      ],
      phase: "review",
      project: "Project-A",
      status: "created",
      summary: "Review task",
      task_id: "review-task-001",
      task_type: "review",
      updated_at: "2026-05-06T00:00:01.000Z",
    });

    expect(task.context).toMatchObject({
      assigned_to: "codex-review@gpt-6.1-sol",
      metadata: {
        workspace: "/repo/project-a",
      },
      review_for: "source-task-001",
      task_id: "review-task-001",
      task_type: "review",
    });
    expect(task.context).not.toHaveProperty("action");
    expect(task.context).not.toHaveProperty("requested_assigned_to");
  });

  // A task's lesson and note events describe the memory (phase at capture
  // time, content hash, redaction state), not the task. The Runtime no longer
  // lists them with a task (the task-history memory gate was removed on
  // 2026-09-25), and the Coordinator must not merge them if any ever arrive:
  // they must not reach the worker or override what the task itself set.
  test("ignores memory events if any reach the task listing", () => {
    const task = mapRuntimeTask({
      assigned_to: "codex-worker@gpt-6-luna",
      created_at: "2026-09-25T00:00:00.000Z",
      event_count: 4,
      events: [
        {
          content: "start implementation",
          context: {
            metadata: { workspace: "/repo/project-a" },
            phase: "implementation",
            task_id: "impl-001",
          },
          event_id: "evt-1",
          status: "created",
          source: "claude-desktop-local",
          timestamp: "2026-09-25T00:00:00.000Z",
          type: "task_start",
        },
        {
          content: "dispatched",
          context: { dispatch_attempt_note: "kept", task_id: "impl-001" },
          event_id: "evt-2",
          status: "created",
          source: "coordinator",
          timestamp: "2026-09-25T00:00:01.000Z",
          type: "coordination_dispatch",
        },
        {
          content: "observation captured mid-task",
          context: {
            content_hash: "sha256:aaaa",
            memory_kind: "observation",
            metadata: { workspace: "/somewhere/else" },
            phase: "research",
            redaction_state: "redacted",
            task_id: "impl-001",
          },
          event_id: "evt-3",
          status: "created",
          source: "claude-code",
          timestamp: "2026-09-25T00:00:02.000Z",
          type: "note",
        },
        {
          content: "lesson captured mid-task",
          context: { origin_session_id: "session-9", phase: "close", task_id: "impl-001" },
          event_id: "evt-4",
          status: "created",
          source: "claude-code",
          timestamp: "2026-09-25T00:00:03.000Z",
          type: "lesson",
        },
      ],
      phase: "implementation",
      project: "Project-A",
      status: "created",
      summary: "Implementation task",
      task_id: "impl-001",
      updated_at: "2026-09-25T00:00:01.000Z",
    });

    expect(task.context).toEqual({
      dispatch_attempt_note: "kept",
      metadata: { workspace: "/repo/project-a" },
      phase: "implementation",
      task_id: "impl-001",
    });
  });
});
