/**
 * Unit tests for WorkerSessionsService projection ordering.
 *
 * Pins two regressions found while building DCP-AI13 layer 2 (the bridge's
 * pre-dispatch worker_session lookup):
 *
 *   1. The state filter must apply to the PROJECTED (latest-per-key) view, not
 *      to individual events. A session that has been closed by a newer event
 *      must not surface under state=active even if its older opening event
 *      passes the per-event state check.
 *
 *   2. The taskId filter must be supported as a session-identity filter so the
 *      bridge can ask "is there an active session for codex-worker@A on task T?"
 *      without walking the full result set client-side.
 *
 * Tests use an in-memory StorageAdapter stub that returns a controlled event
 * list, exercising only the projection logic (not the persistence layer).
 */

import { describe, expect, test } from "bun:test";

import type { StorageAdapter } from "../../src/adapters/storage/contract.ts";
import { WorkerSessionsService } from "../../src/features/workers/sessions.ts";
import type { StoredEvent } from "../../src/platform/events/envelope.ts";

const PROJECT = "ai-team";
const OWNER = "codex-worker@gpt-6-luna";
const TOOL = "codex";

interface StubOptions {
  readonly events: readonly StoredEvent[];
}

function unimplemented(method: string): never {
  throw new Error(`StubStorageAdapter: ${method} not implemented for these tests`);
}

class StubStorageAdapter implements StorageAdapter {
  constructor(private readonly options: StubOptions) {}

  async listRecent(): Promise<StoredEvent[]> {
    return [...this.options.events];
  }

  // Methods below are not exercised by these tests — fail loudly if called.
  appendEvent(): Promise<StoredEvent> {
    return unimplemented("appendEvent") as never;
  }
  search(): Promise<StoredEvent[]> {
    return unimplemented("search") as never;
  }
  rebuildFactsProjection(): Promise<{ rebuilt: number }> {
    return unimplemented("rebuildFactsProjection") as never;
  }
  listFacts(): Promise<unknown> {
    return unimplemented("listFacts") as never;
  }
  scanTaskHistory(): Promise<unknown> {
    return unimplemented("scanTaskHistory") as never;
  }
  health(): Promise<unknown> {
    return unimplemented("health") as never;
  }
  ensureAgent(): Promise<unknown> {
    return unimplemented("ensureAgent") as never;
  }
  loadAgent(): Promise<unknown> {
    return unimplemented("loadAgent") as never;
  }
  loadAgents(): Promise<unknown> {
    return unimplemented("loadAgents") as never;
  }
  revokeAgent(): Promise<unknown> {
    return unimplemented("revokeAgent") as never;
  }
  storeAgent(): Promise<unknown> {
    return unimplemented("storeAgent") as never;
  }
  acquireTaskLease(): Promise<unknown> {
    return unimplemented("acquireTaskLease") as never;
  }
  releaseTaskLease(): Promise<unknown> {
    return unimplemented("releaseTaskLease") as never;
  }
}

let nextEventTimestampNs = 1;
function makeWorkerSessionEvent(overrides: {
  readonly externalSessionId: string;
  readonly state: "active" | "closed" | "stale";
  readonly taskId?: string;
  readonly ownerAgent?: string;
  readonly tool?: string;
  readonly timestamp?: string;
  readonly resumeSupported?: boolean;
}): StoredEvent {
  const ts =
    overrides.timestamp ??
    `2026-05-02T13:00:${String(nextEventTimestampNs++).padStart(2, "0")}Z`;
  return {
    eventId: `evt-${overrides.externalSessionId}-${overrides.state}-${ts}`,
    project: PROJECT,
    source: overrides.ownerAgent ?? OWNER,
    timestamp: ts,
    type: "worker_session",
    content: `worker_session ${overrides.state}`,
    context: {
      external_session_id: overrides.externalSessionId,
      tool: overrides.tool ?? TOOL,
      task_id: overrides.taskId,
      state: overrides.state,
      resume_supported: overrides.resumeSupported ?? true,
      opened_at: "2026-05-02T13:00:00Z",
      last_used_at: ts,
    },
  } as unknown as StoredEvent;
}

function makeService(events: readonly StoredEvent[]): WorkerSessionsService {
  return new WorkerSessionsService(new StubStorageAdapter({ events }));
}

describe("WorkerSessionsService.listWorkerSessions projection ordering", () => {
  test("REGRESSION: state filter applies to latest projected state, not per-event", async () => {
    // A session was opened (active), then closed by a newer event. Querying
    // state=active must NOT return it. Before the fix, the per-event state
    // check would skip the close event and surface the older open event.
    const open = makeWorkerSessionEvent({
      externalSessionId: "sid-A",
      state: "active",
      taskId: "task-1",
      timestamp: "2026-05-02T13:00:01Z",
    });
    const close = makeWorkerSessionEvent({
      externalSessionId: "sid-A",
      state: "closed",
      taskId: "task-1",
      timestamp: "2026-05-02T13:00:02Z",
    });
    const service = makeService([open, close]);

    const activeOnly = await service.listWorkerSessions({
      project: PROJECT,
      ownerAgent: OWNER,
      state: "active",
    });
    expect(activeOnly.count).toBe(0);
    expect(activeOnly.sessions).toEqual([]);

    const closedOnly = await service.listWorkerSessions({
      project: PROJECT,
      ownerAgent: OWNER,
      state: "closed",
    });
    expect(closedOnly.count).toBe(1);
    expect(closedOnly.sessions[0].state).toBe("closed");
  });

  test("REGRESSION: taskId filter scopes the dedup pass to a specific task", async () => {
    // Codex agent has events for two different tasks. Without taskId filter,
    // the dedup keeps only the newest (task-2). With taskId=task-1, the older
    // event for task-1 must surface.
    const eventForTask1 = makeWorkerSessionEvent({
      externalSessionId: "sid-T1",
      state: "active",
      taskId: "task-1",
      timestamp: "2026-05-02T13:00:01Z",
    });
    const eventForTask2 = makeWorkerSessionEvent({
      externalSessionId: "sid-T2",
      state: "active",
      taskId: "task-2",
      timestamp: "2026-05-02T13:00:05Z",
    });
    const service = makeService([eventForTask1, eventForTask2]);

    const noTaskFilter = await service.listWorkerSessions({
      project: PROJECT,
      ownerAgent: OWNER,
    });
    expect(noTaskFilter.count).toBe(1);
    expect(noTaskFilter.sessions[0].taskId).toBe("task-2");

    const task1Only = await service.listWorkerSessions({
      project: PROJECT,
      ownerAgent: OWNER,
      taskId: "task-1",
    });
    expect(task1Only.count).toBe(1);
    expect(task1Only.sessions[0].taskId).toBe("task-1");
    expect(task1Only.sessions[0].externalSessionId).toBe("sid-T1");

    const task3Missing = await service.listWorkerSessions({
      project: PROJECT,
      ownerAgent: OWNER,
      taskId: "task-3",
    });
    expect(task3Missing.count).toBe(0);
  });

  test("happy path: open event surfaces as a single active session", async () => {
    const open = makeWorkerSessionEvent({
      externalSessionId: "sid-happy",
      state: "active",
      taskId: "task-h",
    });
    const service = makeService([open]);

    const result = await service.listWorkerSessions({
      project: PROJECT,
      ownerAgent: OWNER,
      state: "active",
    });
    expect(result.count).toBe(1);
    expect(result.sessions[0].externalSessionId).toBe("sid-happy");
    expect(result.sessions[0].taskId).toBe("task-h");
  });

  test("multiple agents on same project produce one session per agent", async () => {
    const a = makeWorkerSessionEvent({
      externalSessionId: "sid-a",
      state: "active",
      taskId: "task-a",
      ownerAgent: "codex-worker@gpt-6-luna",
    });
    const b = makeWorkerSessionEvent({
      externalSessionId: "sid-b",
      state: "active",
      taskId: "task-b",
      ownerAgent: "claude-worker@sonnet",
    });
    const service = makeService([a, b]);

    const all = await service.listWorkerSessions({ project: PROJECT });
    expect(all.count).toBe(2);
    const ids = all.sessions.map((s) => s.externalSessionId).sort();
    expect(ids).toEqual(["sid-a", "sid-b"]);
  });

  test("empty event list returns empty result", async () => {
    const service = makeService([]);
    const result = await service.listWorkerSessions({ project: PROJECT });
    expect(result.count).toBe(0);
    expect(result.sessions).toEqual([]);
  });
});
