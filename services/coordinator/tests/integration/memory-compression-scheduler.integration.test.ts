import { describe, expect, test } from "bun:test";

import {
  MEMORY_COMPRESSION_TASK_TYPE,
  MemoryCompressionScheduler,
} from "../../src/features/memory-compression/scheduler.ts";
import type {
  ListMemoryCompressionCandidatesInput,
  RuntimeClient,
  RuntimeMemoryCompressionCandidates,
  RuntimeTask,
  StartTaskInput,
} from "../../src/runtime/client.ts";

const now = "2026-05-02T00:00:00.000Z";

function createRuntimeTask(input: {
  readonly taskId: string;
  readonly taskType?: string;
}): RuntimeTask {
  return {
    created_at: now,
    event_count: 1,
    events: [],
    project: "datacore",
    status: "created",
    summary: "existing task",
    task_id: input.taskId,
    task_type: input.taskType,
    updated_at: now,
  };
}

function createRuntimeClient(input: {
  readonly candidates?: RuntimeMemoryCompressionCandidates;
  readonly existingTasks?: readonly RuntimeTask[];
  readonly candidateRequests?: ListMemoryCompressionCandidatesInput[];
  readonly startedTasks?: StartTaskInput[];
}): RuntimeClient {
  const startedTasks = input.startedTasks ?? [];
  return {
    listMemoryCompressionCandidates: async (request: ListMemoryCompressionCandidatesInput = {}) => {
      input.candidateRequests?.push(request);
      return input.candidates ?? {
        candidates: [],
        count: 0,
        project: "datacore",
        sourceEventCount: 0,
      };
    },
    listTasks: async () => input.existingTasks ?? [],
    startTask: async (task: StartTaskInput) => {
      startedTasks.push(task);
      return {
        content: task.summary,
        context: task.context,
        eventId: "event-started",
        project: task.project ?? "datacore",
        source: task.source,
        timestamp: now,
        type: "task_start",
      };
    },
  } as unknown as RuntimeClient;
}

describe("MemoryCompressionScheduler", () => {
  test("stays completely idle until explicitly enabled", async () => {
    const startedTasks: StartTaskInput[] = [];
    const scheduler = new MemoryCompressionScheduler(
      createRuntimeClient({ startedTasks }),
      {
        coordinatorAgentId: "coordinator-agent",
        enabled: false,
        limit: 20,
        project: "datacore",
        redactionState: "redacted",
      },
    );

    const result = await scheduler.scheduleOnce();

    expect(result).toEqual({
      candidateCount: 0,
      createdCount: 0,
      enabled: false,
      skippedCount: 0,
    });
    expect(startedTasks).toEqual([]);
  });

  test("creates memory.compression tasks from Runtime candidate metadata", async () => {
    const candidateRequests: ListMemoryCompressionCandidatesInput[] = [];
    const startedTasks: StartTaskInput[] = [];
    const scheduler = new MemoryCompressionScheduler(
      createRuntimeClient({
        candidateRequests,
        candidates: {
          candidates: [
            {
              candidateId: "memory:event-a,event-b,event-c",
              compressionRecommended: true,
              eventCount: 3,
              eventIds: ["event-a", "event-b", "event-c"],
              filters: {
                memoryKind: "observation",
                originSessionId: "session-1",
                phase: "implementation",
                redactionState: "redacted",
                source: "claude-code",
                taskId: "source-task-1",
                type: "conversation",
              },
              latestBriefing: {
                eventId: "briefing-1",
                source: "memory-compression-worker",
                summaryOfEventCount: 2,
                summaryOfEventIds: ["event-a", "event-b"],
                timestamp: now,
              },
              latestSourceTimestamp: now,
              reason: "new_events_since_latest_briefing",
              uncompressedEventCount: 1,
              uncompressedEventIds: ["event-c"],
            },
          ],
          count: 1,
          project: "datacore",
          sourceEventCount: 3,
        },
        startedTasks,
      }),
      {
        assignedTo: "memory-worker",
        coordinatorAgentId: "coordinator-agent",
        enabled: true,
        limit: 20,
        memoryKind: "observation",
        project: "datacore",
        redactionState: "redacted",
      },
    );

    const result = await scheduler.scheduleOnce();

    expect(result).toEqual({
      candidateCount: 1,
      createdCount: 1,
      enabled: true,
      skippedCount: 0,
    });
    expect(startedTasks).toHaveLength(1);
    expect(startedTasks[0]).toMatchObject({
      assignedTo: "memory-worker",
      project: "datacore",
      source: "coordinator-agent",
      taskType: MEMORY_COMPRESSION_TASK_TYPE,
    });
    expect(startedTasks[0]?.taskId).toMatch(/^memory-compress-[a-f0-9]{16}$/);
    expect(candidateRequests).toHaveLength(1);
    expect(candidateRequests[0]).toMatchObject({
      limit: 20,
      memoryKind: "observation",
      project: "datacore",
      redactionState: "redacted",
    });
    expect(startedTasks[0]?.context).toEqual({
      memory_compression: {
        candidate_id: "memory:event-a,event-b,event-c",
        event_ids: ["event-c"],
        latest_briefing_event_id: "briefing-1",
        memory_kind: "observation",
        origin_session_id: "session-1",
        phase: "implementation",
        redaction_state: "redacted",
        retrieval: "memory",
        source: "claude-code",
        source_event_ids: ["event-a", "event-b", "event-c"],
        task_id: "source-task-1",
        type: "conversation",
      },
      required_evidence: ["memory_compression_event"],
    });
  });

  test("honors the configured scheduler cadence", async () => {
    const candidateRequests: ListMemoryCompressionCandidatesInput[] = [];
    const startedTasks: StartTaskInput[] = [];
    let nowMs = 1_000;
    const scheduler = new MemoryCompressionScheduler(
      createRuntimeClient({
        candidateRequests,
        candidates: {
          candidates: [],
          count: 0,
          project: "datacore",
          sourceEventCount: 0,
        },
        startedTasks,
      }),
      {
        coordinatorAgentId: "coordinator-agent",
        enabled: true,
        intervalMs: 10_000,
        limit: 20,
        nowMs: () => nowMs,
        project: "datacore",
      },
    );

    await scheduler.scheduleOnce();
    nowMs += 5_000;
    const skipped = await scheduler.scheduleOnce();
    nowMs += 5_001;
    await scheduler.scheduleOnce();

    expect(skipped).toEqual({
      candidateCount: 0,
      createdCount: 0,
      enabled: true,
      skippedCount: 0,
    });
    expect(candidateRequests).toHaveLength(2);
    expect(startedTasks).toEqual([]);
  });

  test("does not create duplicate tasks for an already scheduled candidate", async () => {
    const startedTasks: StartTaskInput[] = [];
    const candidate = {
      candidateId: "memory:event-a",
      compressionRecommended: true,
      eventCount: 1,
      eventIds: ["event-a"],
      filters: {},
      latestBriefing: null,
      latestSourceTimestamp: now,
      reason: "no_linked_briefing" as const,
      uncompressedEventCount: 1,
      uncompressedEventIds: ["event-a"],
    };
    const firstScheduler = new MemoryCompressionScheduler(
      createRuntimeClient({
        candidates: {
          candidates: [candidate],
          count: 1,
          project: "datacore",
          sourceEventCount: 1,
        },
        startedTasks,
      }),
      {
        coordinatorAgentId: "coordinator-agent",
        enabled: true,
        limit: 20,
        project: "datacore",
      },
    );
    await firstScheduler.scheduleOnce();
    const taskId = startedTasks[0]?.taskId as string;

    const secondScheduler = new MemoryCompressionScheduler(
      createRuntimeClient({
        candidates: {
          candidates: [candidate],
          count: 1,
          project: "datacore",
          sourceEventCount: 1,
        },
        existingTasks: [createRuntimeTask({ taskId, taskType: MEMORY_COMPRESSION_TASK_TYPE })],
        startedTasks,
      }),
      {
        coordinatorAgentId: "coordinator-agent",
        enabled: true,
        limit: 20,
        project: "datacore",
      },
    );

    const result = await secondScheduler.scheduleOnce();

    expect(result.createdCount).toBe(0);
    expect(result.skippedCount).toBe(1);
    expect(startedTasks).toHaveLength(1);
  });
});
