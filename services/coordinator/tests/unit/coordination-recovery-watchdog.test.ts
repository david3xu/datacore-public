import { describe, expect, test } from "bun:test";
import { TASK_STATUS } from "@datacore/lifecycle-vocabulary";

import { CoordinationRecoveryWatchdog } from "../../src/features/escalation/recovery-watchdog.ts";
import type {
  AppendEventInput,
  ListEventsInput,
  ListTasksInput,
  ListWorkerSessionsInput,
  ReleaseTaskClaimInput,
  RuntimeClient,
  RuntimeEventEnvelope,
  RuntimeTask,
  RuntimeTaskClaim,
  RuntimeTaskEvent,
  RuntimeWorkerSession,
  StartTaskInput,
  UpdateTaskInput,
} from "../../src/runtime/client.ts";

/**
 * A task_update event that places the task in blocked status with
 * an escalation_reason annotation — same shape Coordinator dispatch
 * writes via blockTaskForEscalatedFailure when preflight rejects a
 * dispatch (e.g. project_workspace_mapping_missing).
 */
function blockTaskEvent(input: Partial<RuntimeTaskEvent> = {}): RuntimeTaskEvent {
  return {
    content: input.content ?? "Coordinator blocked task: project_workspace_mapping_missing.",
    context: input.context ?? {
      escalation_reason: "project_workspace_mapping_missing",
    },
    event_id: input.event_id ?? "task-block-original",
    source: input.source ?? "coordinator",
    status: input.status ?? TASK_STATUS.blocked,
    timestamp: input.timestamp ?? "2026-05-29T00:00:00.000Z",
    type: input.type ?? "task_block",
  };
}

/**
 * A task_update event that carries the recovery signal: an operator
 * has fixed the root cause and is asserting the previously-rejected
 * failure_class is now resolved.
 */
function recoveryTaskEvent(input: Partial<RuntimeTaskEvent> = {}): RuntimeTaskEvent {
  return {
    content: input.content ?? "Operator fixed workspace mapping; retry dispatch.",
    context: input.context ?? {
      metadata: {
        coordinator_recovery_request: true,
        expected_failure_class: "project_workspace_mapping_missing",
      },
    },
    event_id: input.event_id ?? "task-update-recovery",
    source: input.source ?? "claude-desktop-local-20260514",
    // The signal keeps the task blocked: the Runtime refuses blocked ->
    // assigned, so a signal sent as `assigned` never reached the watchdog.
    status: input.status ?? TASK_STATUS.blocked,
    timestamp: input.timestamp ?? "2026-05-29T00:05:00.000Z",
    type: input.type ?? "task_update",
  };
}
function task(input: Partial<RuntimeTask> = {}): RuntimeTask {
  return {
    assigned_to: input.assigned_to ?? "codex-worker@gpt-6-luna",
    created_at: input.created_at ?? "2026-05-29T00:00:00.000Z",
    event_count: input.event_count ?? 2,
    // Default sequence: blocked first, then recovery signal — the
    // realistic production order.
    events: input.events ?? [blockTaskEvent(), recoveryTaskEvent()],
    phase: input.phase ?? "implementation",
    project: input.project ?? "datacore-platform",
    status: input.status ?? TASK_STATUS.blocked,
    summary: input.summary ?? "Task blocked by Coordinator preflight; operator-resolved root cause.",
    task_id: input.task_id ?? "DCP-REC-1",
    task_type: input.task_type ?? "slice",
    updated_at: input.updated_at ?? "2026-05-29T00:05:00.000Z",
    ...(input.review_for ? { review_for: input.review_for } : {}),
    ...(input.rework_of ? { rework_of: input.rework_of } : {}),
  };
}

function event(input: Partial<RuntimeEventEnvelope> = {}): RuntimeEventEnvelope {
  return {
    content: input.content ?? "Coordinator recovery watchdog requeued task.",
    context: input.context ?? {
      datacore_recovery_attempt: 1,
      work_id: "DCP-REC-1",
      work_kind: "task",
    },
    eventId: input.eventId ?? "recovery-event-1",
    project: input.project ?? "datacore-platform",
    source: input.source ?? "coordinator",
    timestamp: input.timestamp ?? "2026-05-29T00:06:00.000Z",
    type: input.type ?? "coordination_recovered",
  };
}
class RecordingRuntimeClient {
  readonly appendEventCalls: AppendEventInput[] = [];
  readonly getTaskTeamStateCalls: { readonly project: string; readonly taskId: string }[] = [];
  readonly listEventsCalls: ListEventsInput[] = [];
  readonly listTasksCalls: ListTasksInput[] = [];
  readonly listWorkerSessionsCalls: ListWorkerSessionsInput[] = [];
  readonly releaseTaskClaimCalls: ReleaseTaskClaimInput[] = [];
  readonly startTaskCalls: StartTaskInput[] = [];
  readonly updateTaskCalls: UpdateTaskInput[] = [];
  readonly activeLeaseIds = new Map<string, string>();

  releaseError?: Error;
  teamStateError?: Error;

  constructor(
    private readonly tasks: readonly RuntimeTask[],
    private readonly events: readonly RuntimeEventEnvelope[] = [],
    private readonly eventsByType: Record<string, readonly RuntimeEventEnvelope[]> = {},
  ) {}

  async appendEvent(input: AppendEventInput): Promise<RuntimeEventEnvelope> {
    this.appendEventCalls.push(input);
    return event({
      context: input.context,
      project: input.project,
      source: input.source,
      type: input.type,
    });
  }

  async getTaskTeamState(input: { readonly project: string; readonly taskId: string }) {
    this.getTaskTeamStateCalls.push(input);
    if (this.teamStateError) throw this.teamStateError;
    const leaseId = this.activeLeaseIds.get(input.taskId);
    return { lease: leaseId ? { leaseId } : undefined };
  }

  async listEvents(input: ListEventsInput = {}): Promise<readonly RuntimeEventEnvelope[]> {
    this.listEventsCalls.push(input);
    if (input.type && this.eventsByType[input.type]) {
      return this.eventsByType[input.type];
    }
    return this.events;
  }

  async listTasks(input: ListTasksInput = {}): Promise<readonly RuntimeTask[]> {
    this.listTasksCalls.push(input);
    return this.tasks;
  }
  async listWorkerSessions(
    input: ListWorkerSessionsInput = {},
  ): Promise<readonly RuntimeWorkerSession[]> {
    this.listWorkerSessionsCalls.push(input);
    return [];
  }

  async releaseTaskClaim(input: ReleaseTaskClaimInput): Promise<RuntimeTaskClaim> {
    this.releaseTaskClaimCalls.push(input);
    if (this.releaseError) {
      throw this.releaseError;
    }
    return {
      claimantAgentId: "coordinator",
      claimedAt: "2026-05-29T00:00:30.000Z",
      expiresAt: "2026-05-29T00:00:30.000Z",
      leaseId: input.leaseId,
      project: input.project,
      releasedAt: "2026-05-29T00:06:00.000Z",
      taskId: input.taskId,
      taskType: "slice",
      workKind: "task",
    };
  }

  async startTask(input: StartTaskInput): Promise<RuntimeEventEnvelope> {
    this.startTaskCalls.push(input);
    return event({ context: input.context, project: input.project, source: input.source, type: "task_start" });
  }

  async updateTask(input: UpdateTaskInput): Promise<RuntimeEventEnvelope> {
    this.updateTaskCalls.push(input);
    return event({
      context: input.context,
      project: input.project,
      source: input.source,
      type: "task_update",
    });
  }
}
function watchdog(
  client: RecordingRuntimeClient,
  overrides: { readonly enabled?: boolean; readonly maxAttempts?: number } = {},
): CoordinationRecoveryWatchdog {
  return new CoordinationRecoveryWatchdog(
    client as unknown as RuntimeClient,
    {
      coordinatorAgentId: "coordinator",
      enabled: overrides.enabled ?? true,
      maxAttempts: overrides.maxAttempts ?? 3,
      project: "datacore-platform",
      scanLimit: 50,
    },
  );
}

describe("CoordinationRecoveryWatchdog", () => {
  test("requeues a blocked task to assigned when operator recovery signal matches the actual failure class", async () => {
    // Happy path: a blocked task whose most recent task_update event
    // carries coordinator_recovery_request=true with an
    // expected_failure_class that matches the actual escalation_reason
    // from the earlier task_block event. Watchdog requeues to
    // assigned status, restores original assignee, emits
    // coordination_recovered audit event.
    const unrelatedHistory = Array.from({ length: 30 }, (_, index) =>
      event({
        context: {
          lease_id: `lease-${index}`,
          work_id: `other-task-${index}`,
          work_kind: "task",
        },
        type: "coordination_claimed",
      }),
    );
    const client = new RecordingRuntimeClient(
      [task()],
      unrelatedHistory,
      { coordination_claimed: unrelatedHistory },
    );
    client.activeLeaseIds.set("DCP-REC-1", "lease-current");
    await watchdog(client).scheduleOnce();

    expect(client.getTaskTeamStateCalls).toEqual([
      { project: "datacore-platform", taskId: "DCP-REC-1" },
    ]);
    expect(client.releaseTaskClaimCalls[0]?.leaseId).toBe("lease-current");
    expect(client.listEventsCalls.some((input) => input.type === "coordination_claimed")).toBe(false);

    expect(client.listTasksCalls).toEqual([
      {
        limit: 50,
        project: "datacore-platform",
        status: "blocked",
      },
    ]);
    // A retry is forked instead of moving the blocked task to assigned,
    // which the Runtime's status-regression guard refuses.
    expect(client.startTaskCalls).toHaveLength(1);
    expect(client.startTaskCalls[0]).toMatchObject({
      assignedTo: "codex-worker@gpt-6-luna",
      project: "datacore-platform",
      source: "coordinator",
      status: TASK_STATUS.created,
      taskId: "DCP-REC-1-retry-1",
      taskType: "slice",
    });
    expect(client.startTaskCalls[0]?.context).toMatchObject({
      datacore_recovery_actual_failure_class: "project_workspace_mapping_missing",
      datacore_recovery_attempt: 1,
      datacore_recovery_expected_failure_class: "project_workspace_mapping_missing",
      datacore_recovery_requested_by_watchdog: true,
      retry_of: "DCP-REC-1",
      retry_root: "DCP-REC-1",
    });
    // The blocked original is retired, not re-queued.
    expect(client.updateTaskCalls).toHaveLength(1);
    expect(client.updateTaskCalls[0]).toMatchObject({
      status: TASK_STATUS.failed,
      taskId: "DCP-REC-1",
    });
    expect(client.appendEventCalls).toHaveLength(1);
    expect(client.appendEventCalls[0]).toMatchObject({
      project: "datacore-platform",
      source: "coordinator",
      type: "coordination_recovered",
    });
    expect(client.appendEventCalls[0]?.context).toMatchObject({
      datacore_recovery_actual_failure_class: "project_workspace_mapping_missing",
      datacore_recovery_attempt: 1,
      datacore_recovery_expected_failure_class: "project_workspace_mapping_missing",
      datacore_recovery_requested_by_watchdog: true,
      target_agent: "codex-worker@gpt-6-luna",
      work_id: "DCP-REC-1",
      work_kind: "task",
    });
    // Step-1 lease release happens before audit and updateTask writes.
    expect(client.releaseTaskClaimCalls).toHaveLength(1);
    expect(client.releaseTaskClaimCalls[0]).toEqual({
      leaseId: "lease-current",
      project: "datacore-platform",
      taskId: "DCP-REC-1",
    });
  });

  test("does not requeue when the recovery signal is absent", async () => {
    // A blocked task with no recovery signal must not be touched.
    // The watchdog requires an explicit operator assertion before
    // unblocking — no auto-recovery.
    const client = new RecordingRuntimeClient([
      task({
        events: [blockTaskEvent()],
      }),
    ]);

    await watchdog(client).scheduleOnce();

    expect(client.updateTaskCalls).toHaveLength(0);
    expect(client.appendEventCalls).toHaveLength(0);
    expect(client.releaseTaskClaimCalls).toHaveLength(0);
    // listEvents should not be called when the candidate gate fails.
    expect(client.listEventsCalls).toHaveLength(0);
  });
  test("refuses to recover when expected_failure_class does not match actual escalation_reason", async () => {
    // Mismatch case: operator asserts the workspace mapping is
    // fixed, but the task was actually blocked for a different
    // reason. Watchdog refuses to recover — protects against stale
    // or misdirected recovery signals unblocking tasks whose real
    // blocker is different.
    const client = new RecordingRuntimeClient([
      task({
        events: [
          blockTaskEvent({
            context: { escalation_reason: "worker_launcher_not_live" },
          }),
          recoveryTaskEvent(),
        ],
      }),
    ]);

    await watchdog(client).scheduleOnce();

    expect(client.updateTaskCalls).toHaveLength(0);
    expect(client.appendEventCalls).toHaveLength(0);
    expect(client.releaseTaskClaimCalls).toHaveLength(0);
    // The signal is detected, but the failure-class match check
    // rejects before any prior-attempt count is read.
    expect(client.listEventsCalls).toHaveLength(0);
  });

  test("refuses to recover when there is no escalation_reason on any blocked event", async () => {
    // Edge case: a blocked task with no escalation_reason
    // annotation (legacy or manually-blocked task). Even with a
    // valid recovery signal, the failure-class match check needs
    // a concrete actual class to compare against — without one,
    // refuse to act.
    const client = new RecordingRuntimeClient([
      task({
        events: [
          blockTaskEvent({
            // No escalation_reason in context.
            context: { block_reason: "manual hold by operator" },
          }),
          recoveryTaskEvent(),
        ],
      }),
    ]);

    await watchdog(client).scheduleOnce();

    expect(client.updateTaskCalls).toHaveLength(0);
    expect(client.appendEventCalls).toHaveLength(0);
  });
  test("does not requeue when coordinator_recovery_request is false or missing", async () => {
    // Guards against accidental triggers: a task_update event that
    // happens to carry expected_failure_class but does NOT explicitly
    // set coordinator_recovery_request=true is not a recovery signal.
    const client = new RecordingRuntimeClient([
      task({
        events: [
          blockTaskEvent(),
          recoveryTaskEvent({
            context: {
              metadata: {
                expected_failure_class: "project_workspace_mapping_missing",
                // coordinator_recovery_request omitted
              },
            },
          }),
        ],
      }),
    ]);

    await watchdog(client).scheduleOnce();

    expect(client.updateTaskCalls).toHaveLength(0);
    expect(client.appendEventCalls).toHaveLength(0);
  });

  test("uses strict latest-event-wins so a newer non-signaling event overrides an older recovery signal", async () => {
    // If the operator emits a recovery signal but then emits another
    // task_update afterwards (e.g. updating other context), the
    // newer event is what the watchdog sees. If it lacks the
    // signal, the watchdog declines to recover. Mirrors the
    // escalation watchdog's latest-event-wins semantics.
    const client = new RecordingRuntimeClient([
      task({
        events: [
          blockTaskEvent(),
          recoveryTaskEvent({
            event_id: "task-update-recovery-1",
            timestamp: "2026-05-29T00:05:00.000Z",
          }),
          recoveryTaskEvent({
            // Newer event but with no recovery signal — should override.
            context: { phase: "implementation" },
            event_id: "task-update-followup",
            timestamp: "2026-05-29T00:06:00.000Z",
            type: "task_update",
          }),
        ],
      }),
    ]);

    await watchdog(client).scheduleOnce();

    expect(client.updateTaskCalls).toHaveLength(0);
    expect(client.appendEventCalls).toHaveLength(0);
  });
  test("honors the per-task recovery-attempt cap", async () => {
    // With maxAttempts=1: a task that is already the first retry of its
    // chain gets no further retry. The cap comes from the task's lineage,
    // not a window of recent project events.
    const client = new RecordingRuntimeClient([
      task({
        events: [
          { ...blockTaskEvent({ context: { retry_attempt: 1, retry_root: "DCP-REC-1" } }), type: "task_start" },
          blockTaskEvent(),
          recoveryTaskEvent(),
        ],
        task_id: "DCP-REC-1-retry-1",
      }),
    ]);

    await watchdog(client, { maxAttempts: 1 }).scheduleOnce();

    expect(client.startTaskCalls).toHaveLength(0);
    expect(client.updateTaskCalls).toHaveLength(0);
    expect(client.appendEventCalls).toHaveLength(0);
  });

  test("tolerates a task with no active Runtime lease", async () => {
    const client = new RecordingRuntimeClient([task()]);

    await watchdog(client).scheduleOnce();

    expect(client.releaseTaskClaimCalls).toHaveLength(0);
    expect(client.updateTaskCalls).toHaveLength(1);
    expect(client.appendEventCalls).toHaveLength(1);
  });

  test("tolerates Runtime team-state lookup failure and still requeues", async () => {
    const client = new RecordingRuntimeClient([task()]);
    client.teamStateError = new Error("simulated team-state lookup failure");

    await watchdog(client).scheduleOnce();

    expect(client.releaseTaskClaimCalls).toHaveLength(0);
    expect(client.updateTaskCalls).toHaveLength(1);
    expect(client.appendEventCalls).toHaveLength(1);
  });
  test("tolerates release errors and still requeues", async () => {
    // Network or runtime errors on releaseTaskClaim must not block
    // the requeue. The lease will eventually expire on its own TTL.
    const client = new RecordingRuntimeClient([task()]);
    client.activeLeaseIds.set("DCP-REC-1", "lease-original-dispatch");
    client.releaseError = new Error("simulated network failure");

    await watchdog(client).scheduleOnce();

    expect(client.releaseTaskClaimCalls).toHaveLength(1);
    // Requeue completes despite the release failure.
    expect(client.updateTaskCalls).toHaveLength(1);
    expect(client.appendEventCalls).toHaveLength(1);
  });

  test("is a no-op when disabled", async () => {
    // The enabled flag is the operator's master switch — when off,
    // the watchdog must not even hit listTasks. This protects
    // against accidental activation in dev or test environments.
    const client = new RecordingRuntimeClient([task()]);

    await watchdog(client, { enabled: false }).scheduleOnce();

    expect(client.listTasksCalls).toHaveLength(0);
    expect(client.updateTaskCalls).toHaveLength(0);
    expect(client.appendEventCalls).toHaveLength(0);
  });
});
