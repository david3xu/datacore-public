import { describe, expect, test } from "bun:test";
import type { RuntimeWorkerSession } from "@datacore/runtime-contracts";

import type { CliExecutorProfile, CoordinatorTask } from "../../src/executor/contract.ts";
import type { ListWorkerSessionsInput, RuntimeClient } from "../../src/runtime/client.ts";
import { WorkerSessionSelector } from "../../src/features/worker-sessions/selector.ts";

const task: CoordinatorTask = {
  project: "auto-workflow",
  summary: "Implement auto workflow slice",
  taskId: "AUTO1-6",
};

const profile: CliExecutorProfile = {
  command: ["worker"],
  envAllowlist: [],
  executorId: "codex-worker",
  maxParallelism: 1,
  mcpToolBundles: ["implementation_worker"],
  mode: "cli",
  retryBudget: 0,
  sessionPolicy: "resume_if_possible",
  targetAgent: "codex-worker@impl",
  timeoutSeconds: 60,
  workerTool: "codex",
};

function session(input: Partial<RuntimeWorkerSession> = {}): RuntimeWorkerSession {
  return {
    eventId: input.eventId ?? "session-event-1",
    externalSessionId: input.externalSessionId ?? "codex-thread-task",
    lastUsedAt: input.lastUsedAt ?? "2026-05-04T00:01:00.000Z",
    openedAt: input.openedAt ?? "2026-05-04T00:00:00.000Z",
    ownerAgent: input.ownerAgent ?? "codex-worker@impl",
    project: input.project ?? "auto-workflow",
    resumeSupported: input.resumeSupported ?? true,
    state: input.state ?? "active",
    taskId: input.taskId,
    tool: input.tool ?? "codex",
    updatedAt: input.updatedAt ?? "2026-05-04T00:01:00.000Z",
    ...(input.closedAt ? { closedAt: input.closedAt } : {}),
    ...(input.lastResumedAt ? { lastResumedAt: input.lastResumedAt } : {}),
  };
}

class RecordingRuntimeClient {
  readonly calls: ListWorkerSessionsInput[] = [];

  constructor(
    private readonly responses: readonly (readonly RuntimeWorkerSession[])[],
  ) {}

  async listWorkerSessions(
    input: ListWorkerSessionsInput = {},
  ): Promise<readonly RuntimeWorkerSession[]> {
    this.calls.push(input);
    return this.responses[this.calls.length - 1] ?? [];
  }
}

describe("WorkerSessionSelector", () => {
  test("prefers a task-linked worker session", async () => {
    const runtimeClient = new RecordingRuntimeClient([
      [session({ eventId: "task-session", taskId: "AUTO1-6" })],
    ]);

    const selected = await new WorkerSessionSelector(
      runtimeClient as unknown as RuntimeClient,
    ).select(task, profile);

    expect(selected).toMatchObject({
      externalSessionId: "codex-thread-task",
      mode: "resumed",
      sessionEventId: "task-session",
      tool: "codex",
    });
    expect(runtimeClient.calls).toEqual([
      {
        limit: 1,
        ownerAgent: "codex-worker@impl",
        project: "auto-workflow",
        taskId: "AUTO1-6",
        tool: "codex",
      },
    ]);
  });

  test("falls back to project/agent/tool session only when no task session exists", async () => {
    const runtimeClient = new RecordingRuntimeClient([
      [],
      [session({ eventId: "project-session", externalSessionId: "codex-thread-project" })],
    ]);

    const selected = await new WorkerSessionSelector(
      runtimeClient as unknown as RuntimeClient,
    ).select(task, profile);

    expect(selected).toMatchObject({
      externalSessionId: "codex-thread-project",
      mode: "resumed",
      sessionEventId: "project-session",
    });
    expect(runtimeClient.calls).toEqual([
      {
        limit: 1,
        ownerAgent: "codex-worker@impl",
        project: "auto-workflow",
        taskId: "AUTO1-6",
        tool: "codex",
      },
      {
        limit: 1,
        ownerAgent: "codex-worker@impl",
        project: "auto-workflow",
        tool: "codex",
      },
    ]);
  });

  test("does not cross-task fallback when task-linked session is stale", async () => {
    const runtimeClient = new RecordingRuntimeClient([
      [session({ state: "stale", taskId: "AUTO1-6" })],
      [session({ externalSessionId: "wrong-task-session" })],
    ]);

    const selected = await new WorkerSessionSelector(
      runtimeClient as unknown as RuntimeClient,
    ).select(task, profile);

    expect(selected).toEqual({
      fallbackReason: "stale_session",
      mode: "new_session",
      tool: "codex",
    });
    expect(runtimeClient.calls).toHaveLength(1);
  });

  test("recovery dispatch resumes a stale task-linked session without cross-task fallback", async () => {
    const runtimeClient = new RecordingRuntimeClient([
      [session({ eventId: "stale-task-session", taskId: "AUTO1-6", state: "stale" })],
      [session({ externalSessionId: "wrong-task-session" })],
    ]);
    const retryTask: CoordinatorTask = {
      ...task,
      context: {
        datacore_recovery_requested: true,
        retry_of: "AUTO1-6",
      },
      taskId: "AUTO1-6-retry-1",
    };

    const selected = await new WorkerSessionSelector(
      runtimeClient as unknown as RuntimeClient,
    ).select(retryTask, profile);

    expect(selected).toMatchObject({
      externalSessionId: "codex-thread-task",
      mode: "resumed",
      recoveryReason: "stale_worker_session",
      sessionEventId: "stale-task-session",
      tool: "codex",
    });
    expect(runtimeClient.calls).toEqual([
      {
        limit: 1,
        ownerAgent: "codex-worker@impl",
        project: "auto-workflow",
        taskId: "AUTO1-6",
        tool: "codex",
      },
    ]);
  });
});
