import { describe, expect, test } from "bun:test";
import type { RuntimeWorkerSession } from "@datacore/runtime-contracts";

import {
  WorkerSessionCloser,
} from "../../src/features/worker-sessions/closer.ts";
import type {
  AppendEventInput,
  ListWorkerSessionsInput,
  RuntimeEventEnvelope,
} from "../../src/runtime/client.ts";

const PROJECT = "auto-workflow";
const TARGET_AGENT = "codex-worker@gpt-6-luna";
const TOOL = "codex";
const TASK_ID = "TASK-42";
const CLOSED_AT = "2026-05-31T12:00:00.000Z";

function activeSession(input: Partial<RuntimeWorkerSession> = {}): RuntimeWorkerSession {
  return {
    eventId: input.eventId ?? "session-event-1",
    externalSessionId: input.externalSessionId ?? "codex-thread-42",
    lastUsedAt: input.lastUsedAt ?? "2026-05-31T11:00:00.000Z",
    openedAt: input.openedAt ?? "2026-05-31T10:00:00.000Z",
    ownerAgent: input.ownerAgent ?? TARGET_AGENT,
    project: input.project ?? PROJECT,
    resumeSupported: input.resumeSupported ?? true,
    state: input.state ?? "active",
    taskId: input.taskId ?? TASK_ID,
    tool: input.tool ?? TOOL,
    updatedAt: input.updatedAt ?? input.lastUsedAt ?? "2026-05-31T11:00:00.000Z",
  };
}

function stubEvent(input: Partial<RuntimeEventEnvelope> = {}): RuntimeEventEnvelope {
  return {
    content: input.content ?? "worker session closed",
    context: input.context ?? {},
    eventId: input.eventId ?? "close-event-1",
    project: input.project ?? PROJECT,
    source: input.source ?? TARGET_AGENT,
    timestamp: input.timestamp ?? CLOSED_AT,
    type: input.type ?? "worker_session",
  };
}

class RecordingRuntimeClient {
  readonly appendEventCalls: AppendEventInput[] = [];
  readonly listWorkerSessionsCalls: ListWorkerSessionsInput[] = [];

  constructor(private readonly sessions: readonly RuntimeWorkerSession[] = []) {}

  async appendEvent(input: AppendEventInput): Promise<RuntimeEventEnvelope> {
    this.appendEventCalls.push(input);
    return stubEvent({ project: input.project, source: input.source, type: input.type });
  }

  async listWorkerSessions(input: ListWorkerSessionsInput): Promise<readonly RuntimeWorkerSession[]> {
    this.listWorkerSessionsCalls.push(input);
    return this.sessions.filter((s) =>
      (input.ownerAgent === undefined || s.ownerAgent === input.ownerAgent)
        && (input.project === undefined || s.project === input.project)
        && (input.state === undefined || s.state === input.state)
        && (input.tool === undefined || s.tool === input.tool),
    );
  }
}

describe("WorkerSessionCloser", () => {
  describe("closeAfterNewSessionDispatch", () => {
    test("closes an active session after process exit", async () => {
      const session = activeSession();
      const client = new RecordingRuntimeClient([session]);
      const closer = new WorkerSessionCloser(client as never);

      await closer.closeAfterNewSessionDispatch({
        closedAt: CLOSED_AT,
        project: PROJECT,
        targetAgent: TARGET_AGENT,
        taskId: TASK_ID,
        tool: TOOL,
      });

      expect(client.listWorkerSessionsCalls).toHaveLength(1);
      expect(client.listWorkerSessionsCalls[0]).toMatchObject({
        ownerAgent: TARGET_AGENT,
        project: PROJECT,
        state: "active",
        tool: TOOL,
      });

      expect(client.appendEventCalls).toHaveLength(1);
      const emitted = client.appendEventCalls[0]!;
      expect(emitted.type).toBe("worker_session");
      expect(emitted.source).toBe(TARGET_AGENT);
      expect(emitted.forwardedAgentId).toBe(TARGET_AGENT);
      expect(emitted.project).toBe(PROJECT);
      expect(emitted.context?.state).toBe("closed");
      expect(emitted.context?.external_session_id).toBe(session.externalSessionId);
      expect(emitted.context?.opened_at).toBe(session.openedAt);
      expect(emitted.context?.resume_supported).toBe(session.resumeSupported);
      expect(emitted.context?.last_used_at).toBe(CLOSED_AT);
      expect(emitted.context?.closed_at).toBe(CLOSED_AT);
      expect(emitted.context?.tool).toBe(TOOL);
      expect(emitted.context?.task_id).toBe(TASK_ID);
    });

    test("is a no-op when no active session exists", async () => {
      const client = new RecordingRuntimeClient([]);
      const closer = new WorkerSessionCloser(client as never);

      await closer.closeAfterNewSessionDispatch({
        closedAt: CLOSED_AT,
        project: PROJECT,
        targetAgent: TARGET_AGENT,
        tool: TOOL,
      });

      expect(client.listWorkerSessionsCalls).toHaveLength(1);
      expect(client.appendEventCalls).toHaveLength(0);
    });

    test("does not include task_id in context when taskId is absent", async () => {
      const session = activeSession({ taskId: undefined });
      // Patch: remove taskId from the session
      const sessionWithoutTask = { ...session, taskId: undefined };
      const client = new RecordingRuntimeClient([sessionWithoutTask]);
      const closer = new WorkerSessionCloser(client as never);

      await closer.closeAfterNewSessionDispatch({
        closedAt: CLOSED_AT,
        project: PROJECT,
        targetAgent: TARGET_AGENT,
        tool: TOOL,
        // no taskId
      });

      expect(client.appendEventCalls).toHaveLength(1);
      expect(client.appendEventCalls[0]!.context?.task_id).toBeUndefined();
    });

    test("queries only the active state", async () => {
      const staleSession = activeSession({ state: "stale" });
      const closedSession = activeSession({ state: "closed", eventId: "s2" });
      const client = new RecordingRuntimeClient([staleSession, closedSession]);
      const closer = new WorkerSessionCloser(client as never);

      await closer.closeAfterNewSessionDispatch({
        closedAt: CLOSED_AT,
        project: PROJECT,
        targetAgent: TARGET_AGENT,
        tool: TOOL,
      });

      // Only active sessions returned, so nothing to close.
      expect(client.appendEventCalls).toHaveLength(0);
    });

    test("preserves resume_supported=false from the original session", async () => {
      const session = activeSession({ resumeSupported: false });
      const client = new RecordingRuntimeClient([session]);
      const closer = new WorkerSessionCloser(client as never);

      await closer.closeAfterNewSessionDispatch({
        closedAt: CLOSED_AT,
        project: PROJECT,
        targetAgent: TARGET_AGENT,
        tool: TOOL,
      });

      expect(client.appendEventCalls[0]!.context?.resume_supported).toBe(false);
    });
  });
});
