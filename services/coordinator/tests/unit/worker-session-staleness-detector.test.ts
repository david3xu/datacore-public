import { describe, expect, test } from "bun:test";
import type { RuntimeWorkerSession } from "@datacore/runtime-contracts";

import { WorkerSessionStalenessDetector } from "../../src/features/worker-sessions/staleness-detector.ts";
import type {
  AppendEventInput,
  ListWorkerSessionsInput,
  RuntimeClient,
  RuntimeEventEnvelope,
} from "../../src/runtime/client.ts";

const PROJECT = "auto-workflow";
const WORKER_AGENT = "codex-worker@impl";
const STALENESS_AFTER_SECONDS = 3600;
const NOW_MS = Date.parse("2026-05-04T12:00:00.000Z");

function activeSession(input: Partial<RuntimeWorkerSession> = {}): RuntimeWorkerSession {
  // `taskId` is read with `Object.hasOwn` so an explicit `undefined`
  // in input drops it from the result; `?? defaults` would coerce
  // back to the default and prevent us from modeling unscoped sessions.
  const taskIdProvided = Object.hasOwn(input, "taskId");
  return {
    eventId: input.eventId ?? "session-event-1",
    externalSessionId: input.externalSessionId ?? "codex-thread-task",
    // Default lastUsedAt is 2h ago — outside the 1h threshold.
    lastUsedAt: input.lastUsedAt ?? "2026-05-04T10:00:00.000Z",
    openedAt: input.openedAt ?? "2026-05-04T09:00:00.000Z",
    ownerAgent: input.ownerAgent ?? WORKER_AGENT,
    project: input.project ?? PROJECT,
    resumeSupported: input.resumeSupported ?? true,
    state: input.state ?? "active",
    ...(taskIdProvided ? { taskId: input.taskId } : { taskId: "AUTO1-6" }),
    tool: input.tool ?? "codex",
    updatedAt: input.updatedAt ?? input.lastUsedAt ?? "2026-05-04T10:00:00.000Z",
    ...(input.closedAt ? { closedAt: input.closedAt } : {}),
    ...(input.lastResumedAt ? { lastResumedAt: input.lastResumedAt } : {}),
  };
}

function event(input: Partial<RuntimeEventEnvelope> = {}): RuntimeEventEnvelope {
  return {
    content: input.content ?? "worker session marked stale",
    context: input.context ?? {},
    eventId: input.eventId ?? "stale-event-1",
    project: input.project ?? PROJECT,
    source: input.source ?? WORKER_AGENT,
    timestamp: input.timestamp ?? "2026-05-04T12:00:00.000Z",
    type: input.type ?? "worker_session",
  };
}

class RecordingRuntimeClient {
  readonly appendEventCalls: AppendEventInput[] = [];
  readonly listWorkerSessionsCalls: ListWorkerSessionsInput[] = [];
  appendShouldThrow = false;

  constructor(private readonly sessions: readonly RuntimeWorkerSession[]) {}

  async appendEvent(input: AppendEventInput): Promise<RuntimeEventEnvelope> {
    this.appendEventCalls.push(input);
    if (this.appendShouldThrow) {
      throw new Error("runtime unavailable");
    }
    return event({
      context: input.context,
      project: input.project,
      source: input.source,
      type: input.type,
    });
  }

  async listWorkerSessions(
    input: ListWorkerSessionsInput = {},
  ): Promise<readonly RuntimeWorkerSession[]> {
    this.listWorkerSessionsCalls.push(input);
    return this.sessions.filter((s) =>
      (input.ownerAgent === undefined || s.ownerAgent === input.ownerAgent)
        && (input.project === undefined || s.project === input.project)
        && (input.state === undefined || s.state === input.state)
        && (input.taskId === undefined || s.taskId === input.taskId)
        && (input.tool === undefined || s.tool === input.tool)
    );
  }
}

function detector(
  client: RecordingRuntimeClient,
  overrides: { enabled?: boolean; stalenessAfterSeconds?: number } = {},
): WorkerSessionStalenessDetector {
  return new WorkerSessionStalenessDetector(
    client as unknown as RuntimeClient,
    {
      enabled: overrides.enabled ?? true,
      nowMs: () => NOW_MS,
      project: PROJECT,
      scanLimit: 50,
      stalenessAfterSeconds: overrides.stalenessAfterSeconds ?? STALENESS_AFTER_SECONDS,
    },
  );
}

describe("WorkerSessionStalenessDetector", () => {
  test("emits worker_session(state=stale) for an active session past the threshold", async () => {
    const client = new RecordingRuntimeClient([activeSession()]);

    const result = await detector(client).scheduleOnce();

    expect(result).toEqual({ enabled: true, markedCount: 1, scannedCount: 1 });
    expect(client.listWorkerSessionsCalls).toEqual([
      {
        limit: 50,
        project: PROJECT,
        state: "active",
      },
    ]);
    expect(client.appendEventCalls).toHaveLength(1);
    const call = client.appendEventCalls[0]!;
    expect(call.type).toBe("worker_session");
    expect(call.project).toBe(PROJECT);
    // The forwarded worker is Runtime's effective identity, so source must
    // match it; the Coordinator remains the authenticated proxy.
    expect(call.source).toBe("codex-worker@impl");
    expect(call.forwardedAgentId).toBe("codex-worker@impl");
    expect(call.context).toMatchObject({
      external_session_id: "codex-thread-task",
      opened_at: "2026-05-04T09:00:00.000Z",
      resume_supported: true,
      state: "stale",
      task_id: "AUTO1-6",
      tool: "codex",
    });
    // last_used_at is bumped to the staleness-detection timestamp so
    // the projection's chronological view reflects when the
    // determination was made. opened_at still anchors the original
    // session start.
    expect(call.context?.last_used_at).toBe("2026-05-04T12:00:00.000Z");
  });

  test("does not mark sessions younger than the threshold", async () => {
    // 30min old, threshold is 1h → not stale.
    const fresh = activeSession({ lastUsedAt: "2026-05-04T11:30:00.000Z" });
    const client = new RecordingRuntimeClient([fresh]);

    const result = await detector(client).scheduleOnce();

    expect(result.markedCount).toBe(0);
    expect(result.scannedCount).toBe(1);
    expect(client.appendEventCalls).toHaveLength(0);
  });

  test("treats sessions exactly at the threshold as still fresh (strictly greater than)", async () => {
    // 1h old exactly with a 1h threshold. The check is ageMs > thresholdMs,
    // so equality should not flip a session to stale. The chosen comparator
    // avoids races where the threshold and lastUsedAt round to the same ms
    // and bounces the same session in and out of staleness across ticks.
    const exact = activeSession({ lastUsedAt: "2026-05-04T11:00:00.000Z" });
    const client = new RecordingRuntimeClient([exact]);

    const result = await detector(client).scheduleOnce();

    expect(result.markedCount).toBe(0);
  });

  test("skips sessions whose lastUsedAt cannot be parsed", async () => {
    const malformed = activeSession({ lastUsedAt: "not-a-real-timestamp" });
    const client = new RecordingRuntimeClient([malformed]);

    const result = await detector(client).scheduleOnce();

    expect(result.markedCount).toBe(0);
    expect(client.appendEventCalls).toHaveLength(0);
  });

  test("returns disabled posture without scanning when disabled", async () => {
    const client = new RecordingRuntimeClient([activeSession()]);

    const result = await detector(client, { enabled: false }).scheduleOnce();

    expect(result).toEqual({ enabled: false, markedCount: 0, scannedCount: 0 });
    expect(client.listWorkerSessionsCalls).toHaveLength(0);
    expect(client.appendEventCalls).toHaveLength(0);
  });

  test("continues to scan remaining sessions when one append throws", async () => {
    // Two stale sessions; the first append throws, the second should
    // still be attempted. The detector's per-session try/catch keeps
    // the tick best-effort so one bad session never blocks the rest.
    const first = activeSession({
      eventId: "session-event-1",
      externalSessionId: "thread-1",
      taskId: "AUTO1-1",
    });
    const second = activeSession({
      eventId: "session-event-2",
      externalSessionId: "thread-2",
      ownerAgent: "codex-worker@impl-2",
      taskId: "AUTO1-2",
      tool: "codex-2",
    });
    const client = new RecordingRuntimeClient([first, second]);
    client.appendShouldThrow = true;

    const result = await detector(client).scheduleOnce();

    expect(client.appendEventCalls).toHaveLength(2);
    expect(result.scannedCount).toBe(2);
    // Both attempts increment per the recorder, but markedCount only
    // increments on successful writes. With appendShouldThrow set, both
    // recorded calls threw, so markedCount stays at 0.
    expect(result.markedCount).toBe(0);
  });

  test("preserves resume_supported=false from the active view", async () => {
    const noResume = activeSession({ resumeSupported: false });
    const client = new RecordingRuntimeClient([noResume]);

    await detector(client).scheduleOnce();

    expect(client.appendEventCalls[0]?.context).toMatchObject({
      resume_supported: false,
      state: "stale",
    });
  });

  test("emits unscoped-task content when the active session has no task_id", async () => {
    const unscoped = activeSession({ taskId: undefined });
    const client = new RecordingRuntimeClient([unscoped]);

    await detector(client).scheduleOnce();

    const call = client.appendEventCalls[0]!;
    expect(call.content).toContain("<unscoped>");
    expect(call.context?.task_id).toBeUndefined();
  });
});
