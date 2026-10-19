import { describe, expect, test } from "bun:test";
import { TASK_STATUS } from "@datacore/lifecycle-vocabulary";
import type { RuntimeWorkerSession } from "@datacore/runtime-contracts";

import { WorkerSessionWatchdog } from "../../src/features/worker-sessions/watchdog.ts";
import type { CliExecutorProfile } from "../../src/executor/contract.ts";
import type {
  AppendEventInput,
  ListEventsInput,
  ListTasksInput,
  ListWorkerSessionsInput,
  RuntimeClient,
  RuntimeEventEnvelope,
  RuntimeTask,
  StartTaskInput,
  UpdateTaskInput,
} from "../../src/runtime/client.ts";
import { TaskRouter } from "../../src/router/service.ts";

const profile: CliExecutorProfile = {
  command: ["worker"],
  envAllowlist: [],
  executorId: "codex-worker",
  maxParallelism: 1,
  mcpToolBundles: ["implementation_worker"],
  mode: "cli",
  phases: ["implementation", "rework"],
  retryBudget: 1,
  sessionPolicy: "resume_if_possible",
  targetAgent: "codex-worker@impl",
  timeoutSeconds: 60,
  workerTool: "codex",
};

function task(input: Partial<RuntimeTask> = {}): RuntimeTask {
  return {
    assigned_to: input.assigned_to ?? "codex-worker@impl",
    created_at: input.created_at ?? "2026-05-04T00:00:00.000Z",
    event_count: input.event_count ?? 1,
    events: input.events ?? [],
    phase: input.phase ?? "implementation",
    project: input.project ?? "auto-workflow",
    status: input.status ?? TASK_STATUS.inProgress,
    summary: input.summary ?? "Implement auto workflow slice",
    task_id: input.task_id ?? "AUTO1-6",
    task_type: input.task_type ?? "slice",
    updated_at: input.updated_at ?? "2026-05-04T00:01:00.000Z",
    ...(input.review_for ? { review_for: input.review_for } : {}),
    ...(input.rework_of ? { rework_of: input.rework_of } : {}),
  };
}

function session(input: Partial<RuntimeWorkerSession> = {}): RuntimeWorkerSession {
  return {
    eventId: input.eventId ?? "session-event-1",
    externalSessionId: input.externalSessionId ?? "codex-thread-task",
    lastUsedAt: input.lastUsedAt ?? "2026-05-04T00:01:00.000Z",
    openedAt: input.openedAt ?? "2026-05-04T00:00:00.000Z",
    ownerAgent: input.ownerAgent ?? "codex-worker@impl",
    project: input.project ?? "auto-workflow",
    resumeSupported: input.resumeSupported ?? true,
    state: input.state ?? "stale",
    taskId: input.taskId ?? "AUTO1-6",
    tool: input.tool ?? "codex",
    updatedAt: input.updatedAt ?? "2026-05-04T00:01:00.000Z",
    ...(input.closedAt ? { closedAt: input.closedAt } : {}),
    ...(input.lastResumedAt ? { lastResumedAt: input.lastResumedAt } : {}),
  };
}

function event(input: Partial<RuntimeEventEnvelope> = {}): RuntimeEventEnvelope {
  return {
    content: input.content ?? "watchdog recovery",
    context: input.context ?? {
      recovery_reason: "stale_worker_session",
      work_id: "AUTO1-6",
    },
    eventId: input.eventId ?? "event-1",
    project: input.project ?? "auto-workflow",
    source: input.source ?? "coordinator",
    timestamp: input.timestamp ?? "2026-05-04T00:02:00.000Z",
    type: input.type ?? "note",
  };
}

class RecordingRuntimeClient {
  readonly appendEventCalls: AppendEventInput[] = [];
  readonly listEventsCalls: ListEventsInput[] = [];
  readonly listTasksCalls: ListTasksInput[] = [];
  readonly listWorkerSessionsCalls: ListWorkerSessionsInput[] = [];
  readonly startTaskCalls: StartTaskInput[] = [];
  readonly updateTaskCalls: UpdateTaskInput[] = [];

  constructor(
    private readonly tasks: readonly RuntimeTask[],
    private readonly sessions: readonly RuntimeWorkerSession[],
    private readonly events: readonly RuntimeEventEnvelope[] = [],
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

  async listEvents(input: ListEventsInput = {}): Promise<readonly RuntimeEventEnvelope[]> {
    this.listEventsCalls.push(input);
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
    return this.sessions.filter((session) =>
      (input.ownerAgent === undefined || session.ownerAgent === input.ownerAgent)
        && (input.project === undefined || session.project === input.project)
        && (input.state === undefined || session.state === input.state)
        && (input.taskId === undefined || session.taskId === input.taskId)
        && (input.tool === undefined || session.tool === input.tool)
    );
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

function watchdog(client: RecordingRuntimeClient): WorkerSessionWatchdog {
  return new WorkerSessionWatchdog(
    client as unknown as RuntimeClient,
    new TaskRouter([profile]),
    {
      coordinatorAgentId: "coordinator",
      enabled: true,
      maxAttempts: 2,
      project: "auto-workflow",
      scanLimit: 50,
    },
  );
}

describe("WorkerSessionWatchdog", () => {
  test("requeues an in-progress task with a stale same-task resumable session", async () => {
    const client = new RecordingRuntimeClient([task()], [session()]);

    await watchdog(client).scheduleOnce();

    expect(client.listTasksCalls).toEqual([
      {
        limit: 50,
        project: "auto-workflow",
        status: "active",
      },
    ]);
    expect(client.listWorkerSessionsCalls).toEqual([
      {
        limit: 1,
        ownerAgent: "codex-worker@impl",
        project: "auto-workflow",
        state: "stale",
        taskId: "AUTO1-6",
        tool: "codex",
      },
    ]);
    // A retry is forked instead of moving the in-progress task back to
    // rework, which the Runtime's status-regression guard refuses.
    expect(client.startTaskCalls).toHaveLength(1);
    expect(client.startTaskCalls[0]).toMatchObject({
      assignedTo: "codex-worker@impl",
      project: "auto-workflow",
      source: "coordinator",
      status: TASK_STATUS.created,
      taskId: "AUTO1-6-retry-1",
      taskType: "slice",
    });
    expect(client.startTaskCalls[0]?.context).toMatchObject({
      datacore_recovery_attempt: 1,
      datacore_recovery_external_session_id: "codex-thread-task",
      datacore_recovery_reason: "stale_worker_session",
      datacore_recovery_requested: true,
      datacore_recovery_worker_session_event_id: "session-event-1",
      datacore_recovery_worker_tool: "codex",
      retry_of: "AUTO1-6",
      retry_root: "AUTO1-6",
    });
    // The stale original is retired, not re-queued.
    expect(client.updateTaskCalls).toHaveLength(1);
    expect(client.updateTaskCalls[0]).toMatchObject({
      status: TASK_STATUS.failed,
      taskId: "AUTO1-6",
    });
    expect(client.appendEventCalls[0]?.context).toMatchObject({
      datacore_recovery_reason: "stale_worker_session",
      target_agent: "codex-worker@impl",
      work_id: "AUTO1-6",
      work_kind: "task",
    });
    expect(client.appendEventCalls[0]?.type).toBe("coordination_recovered");
  });

  test("does not use an agent-wide stale session from another task", async () => {
    const client = new RecordingRuntimeClient([
      task({ task_id: "AUTO1-7" }),
    ], [
      session({ taskId: "AUTO1-6" }),
    ]);

    await watchdog(client).scheduleOnce();

    expect(client.listWorkerSessionsCalls[0]).toMatchObject({
      taskId: "AUTO1-7",
    });
    expect(client.updateTaskCalls).toHaveLength(0);
  });

  test("honors the configured recovery attempt budget", async () => {
    // maxAttempts=2 and this task already carries two retries in its
    // lineage, so no further retry is forked. The budget comes from the
    // task's own lineage, not a window of recent project events.
    const client = new RecordingRuntimeClient([
      task({
        events: [
          {
            content: "retry",
            context: { retry_attempt: 2, retry_root: "AUTO1-6" },
            event_id: "start-1",
            source: "coordinator",
            status: TASK_STATUS.created,
            timestamp: "2026-05-04T09:00:00.000Z",
            type: "task_start",
          },
        ],
      }),
    ], [session()]);

    await watchdog(client).scheduleOnce();

    expect(client.startTaskCalls).toHaveLength(0);
    expect(client.updateTaskCalls).toHaveLength(0);
    expect(client.appendEventCalls).toHaveLength(0);
  });
});
