import { describe, expect, test } from "bun:test";
import { TASK_STATUS } from "@datacore/lifecycle-vocabulary";

import { CoordinationEscalationWatchdog } from "../../src/features/escalation/watchdog.ts";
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

function escalationTaskEvent(input: Partial<RuntimeTaskEvent> = {}): RuntimeTaskEvent {
  return {
    content: input.content ?? "Worker requested capability escalation.",
    context: input.context ?? {
      escalation_reason: "Need extended reasoning on multi-file refactor.",
      escalation_requested: true,
      original_complexity: "routine",
    },
    event_id: input.event_id ?? "task-block-1",
    source: input.source ?? "codex-worker@gpt-6-luna",
    status: input.status ?? TASK_STATUS.blocked,
    timestamp: input.timestamp ?? "2026-05-29T00:00:00.000Z",
    // task_block is the type the Runtime writes when a worker
    // PATCHes the task with status=blocked. The watchdog's
    // ESCALATION_SIGNAL_EVENT_TYPES accepts both task_block and
    // task_update; this default mirrors the realistic source of
    // the signal.
    type: input.type ?? "task_block",
  };
}

function task(input: Partial<RuntimeTask> = {}): RuntimeTask {
  return {
    assigned_to: input.assigned_to ?? "codex-worker@gpt-6-luna",
    created_at: input.created_at ?? "2026-05-29T00:00:00.000Z",
    event_count: input.event_count ?? 1,
    events: input.events ?? [escalationTaskEvent()],
    phase: input.phase ?? "implementation",
    project: input.project ?? "auto-workflow",
    status: input.status ?? TASK_STATUS.blocked,
    summary: input.summary ?? "Routine maintenance task that ran into a capability ceiling",
    task_id: input.task_id ?? "DCP-ESC-1",
    task_type: input.task_type ?? "slice",
    updated_at: input.updated_at ?? "2026-05-29T00:00:00.000Z",
    ...(input.review_for ? { review_for: input.review_for } : {}),
    ...(input.rework_of ? { rework_of: input.rework_of } : {}),
  };
}

function event(input: Partial<RuntimeEventEnvelope> = {}): RuntimeEventEnvelope {
  return {
    content: input.content ?? "Coordinator escalation watchdog requeued task.",
    context: input.context ?? {
      datacore_escalation_attempt: 1,
      work_id: "DCP-ESC-1",
      work_kind: "task",
    },
    eventId: input.eventId ?? "escalation-event-1",
    project: input.project ?? "auto-workflow",
    source: input.source ?? "coordinator",
    timestamp: input.timestamp ?? "2026-05-29T00:01:00.000Z",
    type: input.type ?? "coordination_escalated",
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

  /**
   * Optional override: when set to a truthy value, every
   * releaseTaskClaim call rejects with this error. Used by the
   * "tolerates release errors" test.
   */
  releaseError?: Error;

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
      releasedAt: "2026-05-29T00:01:00.000Z",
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
): CoordinationEscalationWatchdog {
  return new CoordinationEscalationWatchdog(
    client as unknown as RuntimeClient,
    {
      coordinatorAgentId: "coordinator",
      enabled: overrides.enabled ?? true,
      maxAttempts: overrides.maxAttempts ?? 1,
      project: "auto-workflow",
      scanLimit: 50,
    },
  );
}

describe("CoordinationEscalationWatchdog", () => {
  test("requeues a blocked task with the escalation signal", async () => {
    // Happy path: a blocked task whose most recent task_update event
    // carries escalation_requested=true and original_complexity=routine
    // gets requeued with task_complexity=complex so re-dispatch runs
    // on the original premium tier. The assignee is restored to the
    // original agent (which is also the agent that emitted the
    // escalation signal).
    //
    const client = new RecordingRuntimeClient([task()]);
    client.activeLeaseIds.set("DCP-ESC-1", "lease-original-dispatch");

    await watchdog(client).scheduleOnce();

    expect(client.listTasksCalls).toEqual([
      {
        limit: 50,
        project: "auto-workflow",
        status: "blocked",
      },
    ]);
    // A retry is forked instead of moving the blocked task back to rework,
    // which the Runtime's status-regression guard refuses.
    expect(client.startTaskCalls).toHaveLength(1);
    expect(client.startTaskCalls[0]).toMatchObject({
      assignedTo: "codex-worker@gpt-6-luna",
      project: "auto-workflow",
      source: "coordinator",
      status: TASK_STATUS.created,
      summary: "Routine maintenance task that ran into a capability ceiling",
      taskId: "DCP-ESC-1-retry-1",
      taskType: "slice",
    });
    expect(client.startTaskCalls[0]?.context).toMatchObject({
      datacore_escalation_attempt: 1,
      datacore_escalation_reason: "capability_ceiling",
      datacore_escalation_requested_by_watchdog: true,
      datacore_escalation_worker_reason: "Need extended reasoning on multi-file refactor.",
      phase: "implementation",
      retry_attempt: 1,
      retry_of: "DCP-ESC-1",
      retry_root: "DCP-ESC-1",
      task_complexity: "complex",
    });
    // Safeguard 1: the original leaves the blocked lane, so the next tick
    // does not fork it again.
    expect(client.updateTaskCalls).toHaveLength(1);
    expect(client.updateTaskCalls[0]).toMatchObject({
      status: TASK_STATUS.failed,
      taskId: "DCP-ESC-1",
    });
    expect(client.updateTaskCalls[0]?.context).toMatchObject({ superseded_by: "DCP-ESC-1-retry-1" });
    expect(client.appendEventCalls).toHaveLength(1);
    expect(client.appendEventCalls[0]).toMatchObject({
      project: "auto-workflow",
      source: "coordinator",
      // coordination_recovered, not coordination_escalated: the latter requires
      // a claimed lease, and the Runtime refused every watchdog write under it.
      type: "coordination_recovered",
    });
    expect(client.appendEventCalls[0]?.context).toMatchObject({
      datacore_escalation_attempt: 1,
      recovery_reason: "capability_ceiling",
      target_agent: "codex-worker@gpt-6-luna",
      task_complexity: "complex",
      work_id: "DCP-ESC-1",
      work_kind: "task",
    });
    // Step-1 reads the authoritative task lease and releases it before
    // the audit and updateTask writes.
    expect(client.getTaskTeamStateCalls).toEqual([
      { project: "auto-workflow", taskId: "DCP-ESC-1" },
    ]);
    expect(client.releaseTaskClaimCalls).toHaveLength(1);
    expect(client.releaseTaskClaimCalls[0]).toEqual({
      leaseId: "lease-original-dispatch",
      project: "auto-workflow",
      taskId: "DCP-ESC-1",
    });
  });

  test("does not requeue a blocked task without the escalation signal", async () => {
    // A blocked task that was blocked for any other reason
    // (operator-blocked, dependency, etc.) must not trigger the
    // escalation watchdog. The contract is strict: requires the
    // task_update with escalation_requested=true AND
    // original_complexity=routine, both set together.
    const client = new RecordingRuntimeClient([
      task({
        events: [
          escalationTaskEvent({
            context: {
              // blocked but for a totally different reason
              block_reason: "waiting on upstream API",
            },
          }),
        ],
      }),
    ]);

    await watchdog(client).scheduleOnce();

    expect(client.updateTaskCalls).toHaveLength(0);
    expect(client.appendEventCalls).toHaveLength(0);
    // listEvents should not even be called because the candidate
    // gate fails before we count prior attempts.
    expect(client.listEventsCalls).toHaveLength(0);
  });

  test("does not requeue when original_complexity is missing or not routine", async () => {
    // Guards against false positives: a task that was already
    // dispatched as complex but happens to set escalation_requested
    // should not loop back through the watchdog. original_complexity
    // must be exactly "routine".
    const client = new RecordingRuntimeClient([
      task({
        events: [
          escalationTaskEvent({
            context: {
              escalation_requested: true,
              original_complexity: "complex",
            },
          }),
        ],
      }),
    ]);

    await watchdog(client).scheduleOnce();

    expect(client.updateTaskCalls).toHaveLength(0);
    expect(client.appendEventCalls).toHaveLength(0);
  });

  test("honors the per-task escalation-attempt cap", async () => {
    // Default maxAttempts=1: a task that is already the first retry of its
    // chain gets no further retry. The cap is read from the task's own
    // lineage -- not a window of recent project events, which undercounts
    // once other tasks escalate too.
    const client = new RecordingRuntimeClient([
      task({
        events: [
          { ...escalationTaskEvent({ context: { retry_attempt: 1, retry_root: "DCP-ESC-1" } }), type: "task_start" },
          escalationTaskEvent(),
        ],
        task_id: "DCP-ESC-1-retry-1",
      }),
    ]);

    await watchdog(client).scheduleOnce();

    expect(client.startTaskCalls).toHaveLength(0);
    expect(client.updateTaskCalls).toHaveLength(0);
    expect(client.appendEventCalls).toHaveLength(0);
  });

  test("a retry of a retry keeps the root, counts the chain and inherits context", async () => {
    // Safeguards 2 and 3: attempts are counted across the chain via the root,
    // and the fork carries the lifecycle context dispatch preconditions need.
    const client = new RecordingRuntimeClient([
      task({
        events: [
          {
            ...escalationTaskEvent({
              context: {
                decision_ref: "decision-7",
                required_evidence: [],
                retry_attempt: 1,
                retry_root: "DCP-ESC-1",
                workspace_intent: { kind: "existing_repo" },
              },
            }),
            type: "task_start",
          },
          escalationTaskEvent(),
        ],
        task_id: "DCP-ESC-1-retry-1",
      }),
    ]);

    await watchdog(client, { maxAttempts: 2 }).scheduleOnce();

    expect(client.startTaskCalls).toHaveLength(1);
    expect(client.startTaskCalls[0]?.taskId).toBe("DCP-ESC-1-retry-2");
    expect(client.startTaskCalls[0]?.context).toMatchObject({
      decision_ref: "decision-7",
      required_evidence: [],
      retry_attempt: 2,
      retry_of: "DCP-ESC-1-retry-1",
      retry_root: "DCP-ESC-1",
      workspace_intent: { kind: "existing_repo" },
    });
  });

  test("prior escalation events for OTHER tasks do not count against this task", async () => {
    // The per-task cap reads work_id from prior coordination_escalated
    // events. Escalations for other tasks must not contaminate this
    // task's counter — otherwise the project as a whole would have
    // only N total escalations ever, instead of N per task.
    const client = new RecordingRuntimeClient(
      [task()],
      [
        event({ context: { work_id: "DCP-ESC-OTHER-1" } }),
        event({ context: { work_id: "DCP-ESC-OTHER-2" } }),
      ],
    );

    await watchdog(client).scheduleOnce();

    expect(client.updateTaskCalls).toHaveLength(1);
    expect(client.appendEventCalls).toHaveLength(1);
  });

  test("processes the most recent lifecycle event when older non-escalation updates exist", async () => {
    // Tasks accumulate many task_block/task_update events over their
    // lifetime. The watchdog must look at the LATEST event in
    // ESCALATION_SIGNAL_EVENT_TYPES, not the first matching one
    // buried in history. This protects against stale signals from
    // earlier escalation attempts that have already been handled.
    const client = new RecordingRuntimeClient([
      task({
        events: [
          escalationTaskEvent({
            event_id: "task-block-older",
            timestamp: "2026-05-28T00:00:00.000Z",
            type: "task_block",
            context: {
              // Earlier in history this task had the signal...
              escalation_requested: true,
              original_complexity: "routine",
            },
          }),
          escalationTaskEvent({
            event_id: "task-update-newest",
            timestamp: "2026-05-29T00:00:00.000Z",
            type: "task_update",
            context: {
              // ...but the most recent task_update is plain blocked.
              block_reason: "different reason entirely",
            },
          }),
        ],
      }),
    ]);

    await watchdog(client).scheduleOnce();

    expect(client.updateTaskCalls).toHaveLength(0);
    expect(client.appendEventCalls).toHaveLength(0);
  });

  test("accepts the escalation signal carried directly in a task_block event", async () => {
    // The realistic source of the signal: a worker calls update_task
    // with status=blocked + escalation context, the Runtime writes
    // a task_block event. The watchdog must recognize the signal in
    // task_block events, not just task_update. This is the case the
    // sub-phase 4 e2e test exercises end-to-end against the mock
    // Runtime — and the case sub-phase 3's first implementation
    // missed (the unit tests defaulted to task_update only).
    const client = new RecordingRuntimeClient([
      task({
        events: [
          escalationTaskEvent({
            type: "task_block",
            context: {
              escalation_reason: "Signal carried by task_block, not task_update.",
              escalation_requested: true,
              original_complexity: "routine",
            },
          }),
        ],
      }),
    ]);

    await watchdog(client).scheduleOnce();

    expect(client.updateTaskCalls).toHaveLength(1);
    expect(client.startTaskCalls[0]?.context).toMatchObject({
      task_complexity: "complex",
    });
    expect(client.appendEventCalls).toHaveLength(1);
  });

  test("a later task_update without the signal clears an earlier task_block that had it", async () => {
    // Latest-event-wins semantics across the union of
    // ESCALATION_SIGNAL_EVENT_TYPES. If a worker writes a
    // task_block with the signal and then writes a task_update
    // (e.g., adding an investigation note) without re-emitting the
    // signal, the watchdog must NOT escalate — the latest event is
    // a non-signaling task_update.
    const client = new RecordingRuntimeClient([
      task({
        events: [
          escalationTaskEvent({
            event_id: "task-block-with-signal",
            timestamp: "2026-05-29T00:00:00.000Z",
            type: "task_block",
            context: {
              escalation_requested: true,
              original_complexity: "routine",
              escalation_reason: "earlier signal",
            },
          }),
          escalationTaskEvent({
            event_id: "task-update-without-signal",
            timestamp: "2026-05-29T01:00:00.000Z",
            type: "task_update",
            context: {
              investigation_note: "looked at logs, restarting worker",
            },
          }),
        ],
      }),
    ]);

    await watchdog(client).scheduleOnce();

    expect(client.updateTaskCalls).toHaveLength(0);
    expect(client.appendEventCalls).toHaveLength(0);
  });

  test("disabled watchdog does nothing", async () => {
    // The watchdog is opt-in via
    // DATACORE_COORDINATION_ESCALATION_WATCHDOG_ENABLED. When
    // disabled it must not touch the Runtime at all — no listTasks
    // call, no listEvents call, no writebacks.
    const client = new RecordingRuntimeClient([task()]);

    await watchdog(client, { enabled: false }).scheduleOnce();

    expect(client.listTasksCalls).toHaveLength(0);
    expect(client.listEventsCalls).toHaveLength(0);
    expect(client.updateTaskCalls).toHaveLength(0);
    expect(client.appendEventCalls).toHaveLength(0);
  });

  test("evaluates concurrent blocked tasks independently", async () => {
    // Multiple blocked tasks in a single project poll cycle:
    // each candidate gate runs independently. One task should
    // requeue while another stays put if only one carries the
    // signal.
    const client = new RecordingRuntimeClient([
      task({ task_id: "DCP-ESC-A" }),
      task({
        task_id: "DCP-ESC-B",
        events: [escalationTaskEvent({ context: { block_reason: "different reason" } })],
      }),
      task({ task_id: "DCP-ESC-C" }),
    ]);

    await watchdog(client).scheduleOnce();

    // A and C carry the default escalation signal; B does not.
    expect(client.updateTaskCalls).toHaveLength(2);
    const requeuedIds = client.updateTaskCalls.map((call) => call.taskId).sort();
    expect(requeuedIds).toEqual(["DCP-ESC-A", "DCP-ESC-C"]);
  });

  test("requeues the task even when there is no active Runtime lease", async () => {
    // The watchdog processes the escalation signal without requiring a lease;
    // release is best-effort cleanup, not a precondition.
    const client = new RecordingRuntimeClient([task()]);

    await watchdog(client).scheduleOnce();

    expect(client.releaseTaskClaimCalls).toHaveLength(0);
    expect(client.appendEventCalls).toHaveLength(1);
    expect(client.updateTaskCalls).toHaveLength(1);
    expect(client.startTaskCalls[0]?.context).toMatchObject({
      task_complexity: "complex",
    });
  });

  test("releases the Runtime's current lease without scanning project claim history", async () => {
    const unrelatedHistory = Array.from({ length: 30 }, (_, index) =>
      event({
        context: { lease_id: `lease-${index}`, work_id: `other-task-${index}`, work_kind: "task" },
        type: "coordination_claimed",
      }),
    );
    const client = new RecordingRuntimeClient([task()], unrelatedHistory);
    client.activeLeaseIds.set("DCP-ESC-1", "lease-current");

    await watchdog(client).scheduleOnce();

    expect(client.releaseTaskClaimCalls).toHaveLength(1);
    expect(client.releaseTaskClaimCalls[0]?.leaseId).toBe("lease-current");
    expect(client.listEventsCalls.some((input) => input.type === "coordination_claimed")).toBe(false);
  });

  test("tolerates a release failure and still requeues the task", async () => {
    // The lease release is best-effort: if the Runtime returns 404
    // (lease already released or expired) or fails for any other
    // reason, the requeue must still proceed. The lease will
    // eventually expire on its own and the task will get re-claimed
    // by the next dispatch cycle.
    const client = new RecordingRuntimeClient([task()]);
    client.activeLeaseIds.set("DCP-ESC-1", "lease-already-gone");
    client.releaseError = new Error("Runtime returned 404 for task-claim release.");

    await watchdog(client).scheduleOnce();

    expect(client.releaseTaskClaimCalls).toHaveLength(1);
    // The release failed, but the requeue completed normally
    expect(client.appendEventCalls).toHaveLength(1);
    expect(client.updateTaskCalls).toHaveLength(1);
    expect(client.startTaskCalls[0]?.context).toMatchObject({
      task_complexity: "complex",
    });
  });
});
