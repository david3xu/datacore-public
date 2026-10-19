import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { RuntimeWorkerSession } from "../../src/runtime/client.ts";
import {
  inspectWorkerSessions,
  parseInspectOptions,
  parseSetStateOptions,
  setWorkerSessionState,
} from "../../src/admin/worker-sessions/cli.ts";
import {
  assertContinuityDispatch,
  assertFinalFallbackState,
  assertLatestSessionState,
  assertOpsRecovery,
  assertCompletedTask,
  assertRequiredTaskEvents,
  assertWorkerBundleDispatch,
  assertWorkerBundleTask,
  assertResumedLatestSession,
  appendStaleWorkerSessionEvent,
  artifactEnv,
  createSessionProofTask,
  hasEventForTask,
  printJsonField,
  summarizeContinuityStart,
  taskIsCompleted,
  waitForRuntimeMatch,
  writeWorkerBundleRegistryFiles,
} from "../../proofs/worker-session-proof-helpers.ts";

function session(input: Partial<RuntimeWorkerSession> = {}): RuntimeWorkerSession {
  return {
    eventId: input.eventId ?? "event-1",
    externalSessionId: input.externalSessionId ?? "codex-thread-1",
    lastUsedAt: input.lastUsedAt ?? "2026-05-04T00:01:00Z",
    openedAt: input.openedAt ?? "2026-05-04T00:00:00Z",
    ownerAgent: input.ownerAgent ?? "codex",
    project: input.project ?? "ai-team",
    resumeSupported: input.resumeSupported ?? true,
    state: input.state ?? "active",
    taskId: input.taskId ?? "TASK-1",
    tool: input.tool ?? "codex",
    updatedAt: input.updatedAt ?? "2026-05-04T00:01:00Z",
    ...(input.closedAt ? { closedAt: input.closedAt } : {}),
    ...(input.lastResumedAt ? { lastResumedAt: input.lastResumedAt } : {}),
  };
}

describe("worker-session CLI helpers", () => {
  test("formats raw inspect output with the existing snake_case shape", async () => {
    const options = parseInspectOptions([
      "--runtime-url",
      "http://runtime",
      "--runtime-token",
      "token",
      "--project",
      "ai-team",
      "--owner-agent",
      "codex",
      "--tool",
      "codex",
      "--state",
      "active",
      "--raw",
    ]);
    const calls: unknown[] = [];
    const output = await inspectWorkerSessions(options, {
      async appendEvent() {
        throw new Error("unexpected append");
      },
      async listWorkerSessions(input) {
        calls.push(input);
        return [session()];
      },
    });

    expect(calls).toEqual([
      {
        limit: 1,
        ownerAgent: "codex",
        project: "ai-team",
        state: "active",
        tool: "codex",
      },
    ]);
    expect(JSON.parse(output)).toMatchObject({
      count: 1,
      project: "ai-team",
      sessions: [
        {
          event_id: "event-1",
          external_session_id: "codex-thread-1",
          owner_agent: "codex",
          state: "active",
          task_id: "TASK-1",
        },
      ],
    });
  });

  test("builds worker_session events for state changes", async () => {
    const options = parseSetStateOptions([
      "--runtime-url",
      "http://runtime",
      "--runtime-token",
      "token",
      "--project",
      "ai-team",
      "--owner-agent",
      "codex",
      "--tool",
      "codex",
      "--external-session-id",
      "codex-thread-1",
      "--opened-at",
      "2026-05-04T00:00:00Z",
      "--task-id",
      "TASK-1",
      "--state",
      "stale",
    ]);
    const calls: unknown[] = [];

    await setWorkerSessionState(options, {
      async appendEvent(input) {
        calls.push(input);
        return {
          content: input.content,
          eventId: "event-2",
          project: input.project,
          source: input.source,
          timestamp: "2026-05-04T00:02:00Z",
          type: input.type,
          ...(input.context ? { context: input.context } : {}),
        };
      },
      async listWorkerSessions() {
        throw new Error("unexpected list");
      },
    }, new Date("2026-05-04T00:02:00Z"));

    expect(calls).toEqual([
      {
        content: "Operator marked codex session codex-thread-1 stale.",
        context: {
          external_session_id: "codex-thread-1",
          last_used_at: "2026-05-04T00:02:00Z",
          opened_at: "2026-05-04T00:00:00Z",
          resume_supported: true,
          state: "stale",
          task_id: "TASK-1",
          tool: "codex",
        },
        project: "ai-team",
        source: "codex",
        type: "worker_session",
      },
    ]);
  });

  test("fails loudly when set-state is missing required state", () => {
    expect(() => parseSetStateOptions([
      "--runtime-url",
      "http://runtime",
      "--runtime-token",
      "token",
      "--project",
      "ai-team",
      "--owner-agent",
      "codex",
      "--tool",
      "codex",
      "--external-session-id",
      "codex-thread-1",
      "--opened-at",
      "2026-05-04T00:00:00Z",
      "--task-id",
      "TASK-1",
    ])).toThrow("--state is required.");
  });
});

describe("worker-session proof polling helpers", () => {
  test("creates Codex session proof tasks through the Runtime client", async () => {
    const calls: unknown[] = [];

    await createSessionProofTask({
      assignedTo: "codex-proof-worker",
      authHeader: "Authorization: Bearer token",
      project: "software-lifecycle",
      runtimeUrl: "http://runtime",
      summary: "Codex continuity proof task TASK-1",
      taskId: "TASK-1",
      taskType: "session-proof",
    }, {
      async appendEvent() {
        throw new Error("unexpected append");
      },
      async listEvents() {
        throw new Error("unexpected events");
      },
      async listTasks() {
        throw new Error("unexpected tasks");
      },
      async listWorkerSessions() {
        throw new Error("unexpected sessions");
      },
      async startTask(input) {
        calls.push(input);
        return {
          content: input.summary,
          eventId: "event-1",
          project: input.project ?? "software-lifecycle",
          source: input.source,
          timestamp: "2026-05-04T00:00:00Z",
          type: "task_start",
        };
      },
    });

    expect(calls).toEqual([{
      assignedTo: "codex-proof-worker",
      project: "software-lifecycle",
      source: "bootstrap",
      summary: "Codex continuity proof task TASK-1",
      taskId: "TASK-1",
      taskType: "session-proof",
    }]);
  });

  test("creates AI-team worker bundle proof tasks through the Runtime client", async () => {
    const calls: unknown[] = [];

    await createSessionProofTask({
      assignedTo: "bundle-proof-worker",
      authHeader: "Authorization: Bearer token",
      project: "software-lifecycle",
      runtimeUrl: "http://runtime",
      summary: "Worker bundle proof task",
      taskId: "worker-bundle-proof-1",
      taskType: "dispatch-proof",
    }, {
      async appendEvent() {
        throw new Error("unexpected append");
      },
      async listEvents() {
        throw new Error("unexpected events");
      },
      async listTasks() {
        throw new Error("unexpected tasks");
      },
      async listWorkerSessions() {
        throw new Error("unexpected sessions");
      },
      async startTask(input) {
        calls.push(input);
        return {
          content: input.summary,
          eventId: "event-1",
          project: input.project ?? "software-lifecycle",
          source: input.source,
          timestamp: "2026-05-04T00:00:00Z",
          type: "task_start",
        };
      },
    });

    expect(calls).toEqual([{
      assignedTo: "bundle-proof-worker",
      project: "software-lifecycle",
      source: "bootstrap",
      summary: "Worker bundle proof task",
      taskId: "worker-bundle-proof-1",
      taskType: "dispatch-proof",
    }]);
  });

  test("writes AI-team worker registry proof files", async () => {
    const directory = await mkdtemp(join(tmpdir(), "worker-bundle-proof-"));
    try {
      await writeWorkerBundleRegistryFiles(directory, "bundle-proof-worker");

      expect(JSON.parse(await readFile(join(directory, "worker-registry.json"), "utf8"))).toEqual({
        workers: [{
          agent_id: "bundle-proof-worker",
          cli: "bundle-proof-worker",
          model_alias: "worker-bundle-proof",
          phases: [],
        }],
      });
      expect(JSON.parse(await readFile(join(directory, "worker-presence.json"), "utf8"))).toEqual({
        contract: "launcher_session_best_effort_v1",
        workers: [],
      });
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });

  test("appends stale Codex worker-session proof events through the Runtime client", async () => {
    const calls: unknown[] = [];

    await appendStaleWorkerSessionEvent({
      authHeader: "Authorization: Bearer codex-token",
      openedAt: "2026-05-04T00:00:00Z",
      project: "software-lifecycle",
      runtimeUrl: "http://runtime",
      taskId: "TASK-2",
      threadId: "codex-thread-1",
      tool: "codex",
    }, {
      async appendEvent(input) {
        calls.push(input);
        return {
          content: input.content,
          eventId: "event-2",
          project: input.project ?? "software-lifecycle",
          source: input.source,
          timestamp: "2026-05-04T00:02:00Z",
          type: input.type,
          ...(input.context ? { context: input.context } : {}),
        };
      },
      async listEvents() {
        throw new Error("unexpected events");
      },
      async listTasks() {
        throw new Error("unexpected tasks");
      },
      async listWorkerSessions() {
        throw new Error("unexpected sessions");
      },
      async startTask() {
        throw new Error("unexpected task start");
      },
    }, new Date("2026-05-04T00:02:03.456Z"));

    expect(calls).toEqual([{
      content: "Marked codex session codex-thread-1 stale before fallback proof.",
      context: {
        external_session_id: "codex-thread-1",
        last_used_at: "2026-05-04T00:02:03Z",
        opened_at: "2026-05-04T00:00:00Z",
        resume_supported: true,
        state: "stale",
        task_id: "TASK-2",
        tool: "codex",
      },
      project: "software-lifecycle",
      source: "codex",
      type: "worker_session",
    }]);
  });

  test("appends stale codex worker-session proof events through the Runtime client", async () => {
    const calls: unknown[] = [];

    await appendStaleWorkerSessionEvent({
      authHeader: "Authorization: Bearer copilot-token",
      openedAt: "2026-05-04T00:00:00Z",
      project: "software-lifecycle",
      runtimeUrl: "http://runtime",
      taskId: "TASK-2",
      threadId: "copilot-thread-1",
      tool: "codex",
    }, {
      async appendEvent(input) {
        calls.push(input);
        return {
          content: input.content,
          eventId: "event-2",
          project: input.project ?? "software-lifecycle",
          source: input.source,
          timestamp: "2026-05-04T00:02:00Z",
          type: input.type,
          ...(input.context ? { context: input.context } : {}),
        };
      },
      async listEvents() {
        throw new Error("unexpected events");
      },
      async listTasks() {
        throw new Error("unexpected tasks");
      },
      async listWorkerSessions() {
        throw new Error("unexpected sessions");
      },
      async startTask() {
        throw new Error("unexpected task start");
      },
    }, new Date("2026-05-04T00:02:03.456Z"));

    expect(calls).toEqual([{
      content: "Marked codex session copilot-thread-1 stale before fallback proof.",
      context: {
        external_session_id: "copilot-thread-1",
        last_used_at: "2026-05-04T00:02:03Z",
        opened_at: "2026-05-04T00:00:00Z",
        resume_supported: true,
        state: "stale",
        task_id: "TASK-2",
        tool: "codex",
      },
      project: "software-lifecycle",
      source: "codex",
      type: "worker_session",
    }]);
  });

  test("matches completed task payloads", () => {
    expect(taskIsCompleted({
      tasks: [{ status: "completed", task_id: "TASK-1" }],
    }, "TASK-1")).toBe(true);
    expect(taskIsCompleted({
      tasks: [{ status: "in_progress", task_id: "TASK-1" }],
    }, "TASK-1")).toBe(false);
  });

  test("asserts quickstart completed task payloads", () => {
    expect(() => assertCompletedTask({
      tasks: [{ status: "completed", task_id: "TASK-1" }],
    }, "TASK-1")).not.toThrow();
    expect(() => assertCompletedTask({
      tasks: [{ status: "created", task_id: "TASK-1" }],
    }, "TASK-1")).toThrow("Expected task status completed");
  });

  test("matches worker_session events by task_id or work_id", () => {
    expect(hasEventForTask({
      events: [{ context: { task_id: "TASK-1" }, type: "worker_session" }],
    }, "worker_session", "TASK-1")).toBe(true);
    expect(hasEventForTask({
      events: [{ context: { work_id: "TASK-1" }, type: "worker_session" }],
    }, "worker_session", "TASK-1")).toBe(true);
    expect(hasEventForTask({
      events: [{ context: { task_id: "TASK-1" }, type: "task_update" }],
    }, "worker_session", "TASK-1")).toBe(false);
  });

  test("asserts required quickstart task events", () => {
    const payload = {
      events: [
        { context: { work_id: "TASK-1" }, type: "coordination_claimed" },
        { context: { task_id: "TASK-1" }, type: "coordination_dispatched" },
      ],
    };
    expect(() => assertRequiredTaskEvents(
      payload,
      "TASK-1",
      ["coordination_claimed", "coordination_dispatched"],
    )).not.toThrow();
    expect(() => assertRequiredTaskEvents(
      payload,
      "TASK-1",
      ["coordination_claimed", "task_complete"],
    )).toThrow("Missing quickstart events: task_complete");
  });

  test("asserts worker bundle task and dispatch audit payloads", () => {
    expect(() => assertWorkerBundleTask({
      tasks: [{
        assigned_to: "bundle-proof-worker",
        project: "software-lifecycle",
        task_id: "TASK-1",
      }],
    }, "TASK-1", "software-lifecycle", "bundle-proof-worker")).not.toThrow();

    expect(() => assertWorkerBundleDispatch({
      events: [
        {
          context: { authenticated_agent_id: "proof-coordinator", work_id: "TASK-1" },
          source: "proof-coordinator",
          type: "coordination_claimed",
        },
        {
          context: {
            executor_id: "proof-executor",
            target_agent: "bundle-proof-worker",
            task_id: "TASK-1",
          },
          type: "coordination_dispatched",
        },
      ],
    }, "TASK-1", {
      coordinatorAgentId: "proof-coordinator",
      executorId: "proof-executor",
      targetAgent: "bundle-proof-worker",
    })).not.toThrow();

    expect(() => assertWorkerBundleDispatch({
      events: [
        {
          context: { work_id: "TASK-1" },
          source: "proof-coordinator",
          type: "coordination_claimed",
        },
        {
          context: {
            executor_id: "wrong",
            target_agent: "bundle-proof-worker",
            task_id: "TASK-1",
          },
          type: "coordination_dispatched",
        },
      ],
    }, "TASK-1", {
      coordinatorAgentId: "proof-coordinator",
      executorId: "proof-executor",
      targetAgent: "bundle-proof-worker",
    })).toThrow("Expected executor_id proof-executor");
  });

  test("waits until Runtime JSON matches and returns the response body", async () => {
    const calls: string[] = [];
    const slept: number[] = [];
    const payload = await waitForRuntimeMatch({
      attempts: 3,
      authHeader: "Authorization: Bearer token",
      intervalMs: 5,
      label: "completed task TASK-1",
      matches: (json) => taskIsCompleted(json, "TASK-1"),
      url: "http://runtime/tasks?task_id=TASK-1",
    }, {
      async readRuntimeJson(url, authHeader) {
        calls.push(`${url} ${authHeader}`);
        return {
          tasks: calls.length === 1
            ? [{ status: "in_progress", task_id: "TASK-1" }]
            : [{ status: "completed", task_id: "TASK-1" }],
        };
      },
      async sleep(ms) {
        slept.push(ms);
      },
    });

    expect(JSON.parse(payload)).toEqual({
      tasks: [{ status: "completed", task_id: "TASK-1" }],
    });
    expect(calls).toEqual([
      "http://runtime/tasks?task_id=TASK-1 Authorization: Bearer token",
      "http://runtime/tasks?task_id=TASK-1 Authorization: Bearer token",
    ]);
    expect(slept).toEqual([5]);
  });
});

describe("worker-session proof assertion helpers", () => {
  const workerEvents = {
    events: [
      {
        context: {
          external_session_id: "codex-thread-1",
          opened_at: "2026-05-04T00:00:00Z",
          state: "active",
          task_id: "TASK-1",
        },
        event_id: "event-1",
        type: "worker_session",
      },
      {
        context: {
          external_session_id: "codex-thread-1",
          last_resumed_at: "2026-05-04T00:02:00Z",
          task_id: "TASK-2",
        },
        event_id: "event-2",
        type: "worker_session",
      },
    ],
  };

  test("summarizes and asserts the initial continuity worker sessions", () => {
    expect(summarizeContinuityStart(workerEvents, "TASK-1", "TASK-2")).toEqual({
      firstOpenedAt: "2026-05-04T00:00:00Z",
      firstSessionEventId: "event-1",
      firstThreadId: "codex-thread-1",
    });
  });

  test("asserts continuity dispatch metadata", () => {
    expect(() => assertContinuityDispatch({
      events: [
        {
          context: {
            session_dispatch_mode: "new_session",
            session_fallback_reason: "missing_session",
            task_id: "TASK-1",
            worker_tool: "codex",
          },
        },
        {
          context: {
            external_session_id: "codex-thread-1",
            session_dispatch_mode: "resumed",
            task_id: "TASK-2",
            worker_session_event_id: "event-1",
            worker_tool: "codex",
          },
        },
      ],
    }, "TASK-1", "TASK-2", "codex-thread-1", "event-1")).not.toThrow();
  });

  test("asserts resumed and final latest session state", () => {
    expect(() => assertResumedLatestSession({
      sessions: [{
        external_session_id: "codex-thread-1",
        last_resumed_at: "2026-05-04T00:02:00Z",
      }],
    }, "codex-thread-1")).not.toThrow();

    expect(assertFinalFallbackState({
      events: [{
        context: {
          session_dispatch_mode: "new_session",
          session_fallback_reason: "stale_session",
          task_id: "TASK-3",
          worker_tool: "codex",
        },
      }],
    }, {
      sessions: [{
        external_session_id: "codex-thread-2",
        opened_at: "2026-05-04T00:03:00Z",
        state: "active",
      }],
    }, "TASK-3", "codex-thread-1")).toEqual({
      latestOpenedAt: "2026-05-04T00:03:00Z",
      latestThreadId: "codex-thread-2",
    });
  });

  test("asserts operator recovery and artifact helpers", () => {
    expect(() => assertLatestSessionState({
      sessions: [{
        external_session_id: "codex-thread-2",
        state: "active",
      }],
    }, "codex-thread-2", "active", "after recovery")).not.toThrow();

    expect(() => assertOpsRecovery({
      events: [{
        context: {
          session_dispatch_mode: "new_session",
          session_fallback_reason: "stale_session",
          work_id: "TASK-4",
        },
      }],
    }, {
      sessions: [{
        external_session_id: "codex-thread-3",
        state: "active",
      }],
    }, "TASK-4", "codex-thread-2")).not.toThrow();

    expect(printJsonField({ token: "abc" }, "token")).toBe("abc");
    expect(artifactEnv({
      latest_opened_at: "opened",
      latest_thread_id: "thread",
      project: "proj",
      runtime_admin_token: "token",
      runtime_http_port: "3000",
      task3: "task",
    })).toContain("RUNTIME_HTTP_PORT='3000'");
  });
});
