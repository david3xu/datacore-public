import { describe, expect, test } from "bun:test";

import { CoordinationAuditEmitter } from "../../src/audit/emitter.ts";
import { TaskExecutionObserver } from "../../src/audit/observer.ts";
import type { RuntimeEventEnvelope } from "../../src/runtime/client.ts";

// Oracles anchored here so a contract change breaks one declaration.
const COORDINATOR_AGENT_ID = "coordinator-operator-test";
const WORKER_AGENT_ID = "worker@impl";
const PROJECT = "test-project";
const TASK_ID = "task-1";
const LEASE_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const INTENT_ID = "3f2504e0-4f89-11d3-9a0c-0305e82c3301";
const EXECUTOR_ID = "cli-executor";
const SUMMARY = "Do the thing.";
const WORKSPACE = "/tmp/worktree";
const TASK_COMPLEXITY = "routine";
const ATTEMPT = 1;
const EXPECTED_EVENT_TYPE = "coordination_dispatch_requested";

interface CapturedAppend {
  readonly context: Record<string, unknown>;
  readonly project: string;
  readonly source: string;
  readonly type: string;
}

function createEmitter(): {
  readonly appends: CapturedAppend[];
  readonly observer: TaskExecutionObserver;
} {
  const appends: CapturedAppend[] = [];
  const runtimeClient = {
    appendEvent: async (input: {
      context?: Record<string, unknown>;
      project?: string;
      source: string;
      type: string;
    }): Promise<RuntimeEventEnvelope> => {
      appends.push({
        context: input.context ?? {},
        project: input.project ?? "",
        source: input.source,
        type: input.type,
      });
      return {} as RuntimeEventEnvelope;
    },
  };
  const emitter = new CoordinationAuditEmitter(runtimeClient as never, {
    coordinatorAgentId: COORDINATOR_AGENT_ID,
  });
  return { appends, observer: new TaskExecutionObserver(emitter) };
}

describe("recordDispatchRequested (ADR 0027 pull dispatch)", () => {
  test("emits the coordination_dispatch_requested type, not a new outcome type", async () => {
    const { appends, observer } = createEmitter();

    await observer.recordDispatchRequested({
      attempt: ATTEMPT,
      executorId: EXECUTOR_ID,
      intentId: INTENT_ID,
      leaseId: LEASE_ID,
      project: PROJECT,
      summary: SUMMARY,
      taskId: TASK_ID,
      workerAgentId: WORKER_AGENT_ID,
    });

    expect(appends).toHaveLength(1);
    expect(appends[0]?.type).toBe(EXPECTED_EVENT_TYPE);
    expect(appends[0]?.project).toBe(PROJECT);
  });

  test("carries the fields the bridge needs to spawn without re-deriving routing", async () => {
    const { appends, observer } = createEmitter();

    await observer.recordDispatchRequested({
      attempt: ATTEMPT,
      executorId: EXECUTOR_ID,
      intentId: INTENT_ID,
      leaseId: LEASE_ID,
      project: PROJECT,
      summary: SUMMARY,
      taskComplexity: TASK_COMPLEXITY,
      taskId: TASK_ID,
      workerAgentId: WORKER_AGENT_ID,
      workspace: WORKSPACE,
    });

    const context = appends[0]?.context ?? {};
    expect(context.intent_id).toBe(INTENT_ID);
    expect(context.work_id).toBe(TASK_ID);
    expect(context.work_kind).toBe("task");
    expect(context.target_agent).toBe(WORKER_AGENT_ID);
    expect(context.executor_id).toBe(EXECUTOR_ID);
    expect(context.summary).toBe(SUMMARY);
    expect(context.task_complexity).toBe(TASK_COMPLEXITY);
    expect(context.workspace).toBe(WORKSPACE);
    expect(context.attempt).toBe(ATTEMPT);
  });

  test("omits optional fields rather than emitting undefined or empty values", async () => {
    const { appends, observer } = createEmitter();

    await observer.recordDispatchRequested({
      attempt: ATTEMPT,
      executorId: EXECUTOR_ID,
      intentId: INTENT_ID,
      leaseId: LEASE_ID,
      project: PROJECT,
      summary: SUMMARY,
      taskId: TASK_ID,
      workerAgentId: WORKER_AGENT_ID,
    });

    const context = appends[0]?.context ?? {};
    expect("task_complexity" in context).toBe(false);
    expect("workspace" in context).toBe(false);
  });

  test("uses stderr when the executor provides an empty failure detail", async () => {
    const { appends, observer } = createEmitter();

    const outcome = await observer.observeExecutionResult({
      attempt: ATTEMPT,
      executorId: EXECUTOR_ID,
      leaseId: LEASE_ID,
      project: PROJECT,
      taskId: TASK_ID,
      result: {
        completedAt: "2026-10-04T00:00:00.000Z",
        durationMs: 100,
        exitCode: 1,
        executorId: EXECUTOR_ID,
        failureDetail: "",
        startedAt: "2026-10-04T00:00:00.000Z",
        stderr: "useful stderr",
        stdout: "",
        targetAgent: WORKER_AGENT_ID,
        taskId: TASK_ID,
        timedOut: false,
      },
      escalateOnFailure: false,
    });

    expect(outcome).toMatchObject({
      failureDetail: "useful stderr",
      outcome: "failed",
    });
    expect(appends[0]?.context.failure_detail).toBe("useful stderr");
  });
});
