import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { CoordinationAuditEmitter } from "../../src/audit/emitter.ts";
import { TaskExecutionObserver } from "../../src/audit/observer.ts";
import { TaskClaimer } from "../../src/claimer/service.ts";
import { WorkerSessionSelector } from "../../src/features/worker-sessions/selector.ts";
import { WorkerSessionCloser } from "../../src/features/worker-sessions/closer.ts";
import { CoordinatorService } from "../../src/features/dispatch/service.ts";
import { TaskRetryStateReader } from "../../src/features/dispatch/retry-state.ts";
import { CoordinationEscalationWatchdog } from "../../src/features/escalation/watchdog.ts";
import { CliExecutor } from "../../src/executor/cli.ts";
import { loadExecutorProfiles } from "../../src/executor/config.ts";
import { TaskPoller } from "../../src/poller/service.ts";
import { TaskRouter } from "../../src/router/service.ts";
import { RuntimeClient, type RuntimeEventEnvelope } from "../../src/runtime/client.ts";
import {
  startMockRuntimeServer,
  type MockRuntimeServer,
} from "@datacore/platform-test-support/mock-runtime";

const apiKey = "coordinator-e2e-test-api-key";
const defaultProject = `coordinator-e2e-${randomUUID().slice(0, 8)}`;
let serverPort = 0;
const coordinatorAgentId = `coordinator-${randomUUID().slice(0, 8)}`;
const workerAgentId = `codex-worker@e2e-${randomUUID().slice(0, 8)}`;

let runtime: MockRuntimeServer | undefined;
let coordinatorToken = "";
let workerToken = "";
const tempDirs = new Set<string>();

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "datacore-coordinator-e2e-"));
  tempDirs.add(dir);
  return dir;
}

async function createFile(directory: string, name: string, body: string): Promise<string> {
  const path = join(directory, name);
  await writeFile(path, body, { mode: 0o755 });
  return path;
}

async function request(path: string, token: string, init?: RequestInit): Promise<Response> {
  let lastError: unknown;
  await Bun.sleep(75);

  for (let attempt = 0; attempt < 25; attempt += 1) {
    try {
      return await fetch(`http://127.0.0.1:${serverPort}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          ...(init?.headers ?? {}),
        },
      });
    } catch (error) {
      lastError = error;
      await Bun.sleep(Math.min(250, 20 * (attempt + 1)));
    }
  }

  throw lastError;
}

async function seedTask(
  taskId: string,
  summary: string,
  options: {
    readonly assignedTo?: string | null;
    readonly context?: Record<string, unknown>;
    readonly phase?: string;
    readonly reviewFor?: string;
    readonly reworkOf?: string;
    readonly taskType?: string;
  } = {},
): Promise<void> {
  const context: Record<string, unknown> = {
    ...(options.context ?? {}),
  };
  if (options.phase !== undefined) {
    context.phase = options.phase;
  }
  // The Runtime refuses a runnable implementation task with no link to prior
  // design or decision work (guards.ts assertImplementationReadiness), and the
  // mock now does too. Seed tasks carry a decision_ref unless the caller
  // supplies its own link.
  if (
    context.phase === "implementation" &&
    context.decision_ref === undefined &&
    context.parent_task_id === undefined &&
    context.depends_on === undefined
  ) {
    context.decision_ref = `e2e-decision-${taskId}`;
  }
  if (options.reviewFor !== undefined) {
    context.review_for = options.reviewFor;
  }
  if (options.reworkOf !== undefined) {
    context.rework_of = options.reworkOf;
  }

  const response = await request("/api/v1/tasks", apiKey, {
    body: JSON.stringify({
      ...(options.assignedTo === undefined
        ? { assigned_to: workerAgentId }
        : options.assignedTo === null
          ? {}
          : { assigned_to: options.assignedTo }),
      ...(Object.keys(context).length > 0 ? { context } : {}),
      source: "bootstrap",
      summary,
      task_id: taskId,
      ...(options.taskType ? { task_type: options.taskType } : {}),
    }),
    method: "POST",
  });
  expect(response.status).toBe(201);
}

async function seedTaskActionRequest(input: {
  readonly action: "continue" | "delegate" | "review" | "rework";
  readonly requestedAssignedTo?: string;
  readonly source?: string;
  readonly taskId: string;
}): Promise<void> {
  const response = await request("/api/v1/events", apiKey, {
    body: JSON.stringify({
      content: `Requested lifecycle action ${input.action}.`,
      context: {
        action: input.action,
        ...(input.requestedAssignedTo
          ? { requested_assigned_to: input.requestedAssignedTo }
          : {}),
        status: "created",
        summary: "seeded action",
        task_id: input.taskId,
      },
      project: defaultProject,
      source: input.source ?? "claude-desktop",
      type: "task_action_request",
    }),
    method: "POST",
  });
  expect(response.status).toBe(201);
}

async function seedTaskReviewVerdict(input: {
  readonly content: string;
  readonly evidence?: readonly string[];
  readonly reviewFor: string;
  readonly source?: string;
  readonly taskId: string;
  readonly verdict: "approved" | "escalated" | "rework_requested";
}): Promise<void> {
  const response = await request("/api/v1/events", apiKey, {
    body: JSON.stringify({
      content: input.content,
      context: {
        ...(input.evidence ? { evidence: [...input.evidence] } : {}),
        phase: "review",
        review_for: input.reviewFor,
        review_verdict: input.verdict,
        status: "created",
        summary: "seeded review verdict",
        task_id: input.taskId,
      },
      project: defaultProject,
      source: input.source ?? "reviewer-1",
      type: "task_review_verdict",
    }),
    method: "POST",
  });
  expect(response.status).toBe(201);
}

async function seedWorkerSession(input: {
  readonly externalSessionId: string;
  readonly ownerAgent?: string;
  readonly resumeSupported?: boolean;
  readonly state: "active" | "closed" | "stale";
  readonly tool: string;
}): Promise<{ readonly eventId: string }> {
  const response = await request("/api/v1/events", apiKey, {
    body: JSON.stringify({
      content: `Worker session snapshot for ${input.tool}.`,
      context: {
        external_session_id: input.externalSessionId,
        last_used_at: "2026-04-27T04:00:00.000Z",
        opened_at: "2026-04-27T03:00:00.000Z",
        resume_supported: input.resumeSupported ?? true,
        state: input.state,
        tool: input.tool,
      },
      project: defaultProject,
      source: input.ownerAgent ?? workerAgentId,
      type: "worker_session",
    }),
    method: "POST",
  });
  expect(response.status).toBe(201);
  const payload = (await response.json()) as { readonly event_id: string };
  return { eventId: payload.event_id };
}

function createRuntimeClient(): RuntimeClient {
  return new RuntimeClient({
    bearerToken: coordinatorToken,
    taskScanLimit: 100,
    url: `http://127.0.0.1:${serverPort}`,
  });
}

async function listEvents(type?: string): Promise<readonly RuntimeEventEnvelope[]> {
  return await createRuntimeClient().listEvents({
    limit: 100,
    project: defaultProject,
    type,
  });
}

async function readTask(taskId: string): Promise<{
  readonly assigned_to?: string;
  readonly phase?: string;
  readonly rework_of?: string;
  readonly status: string;
  readonly task_id: string;
}> {
  const response = await request(
    `/api/v1/tasks?project=${encodeURIComponent(defaultProject)}&status=all&task_id=${encodeURIComponent(taskId)}`,
    apiKey,
  );
  expect(response.status).toBe(200);
  const payload = (await response.json()) as {
    readonly tasks: Array<{
      readonly assigned_to?: string;
      readonly phase?: string;
      readonly rework_of?: string;
      readonly status: string;
      readonly task_id: string;
    }>;
  };
  expect(payload.tasks).toHaveLength(1);
  return payload.tasks[0]!;
}

function findByTaskId(
  events: readonly RuntimeEventEnvelope[],
  taskId: string,
): RuntimeEventEnvelope | undefined {
  return events.find((event) => {
    if (event.context?.work_id === taskId) {
      return true;
    }
    if (event.context?.task_id === taskId) {
      return true;
    }
    return false;
  });
}

function listTaskEventsByType(
  events: readonly RuntimeEventEnvelope[],
  taskId: string,
): RuntimeEventEnvelope[] {
  return events
    .filter((event) => findByTaskId([event], taskId) !== undefined)
    .sort((left, right) => left.timestamp.localeCompare(right.timestamp));
}

async function buildCoordinator(
  command: readonly string[],
  envAllowlist: readonly string[],
  envSource: NodeJS.ProcessEnv,
  retryBudget = 3,
  rawProfileOverrides: Record<string, unknown> = {},
): Promise<{
  readonly coordinator: CoordinatorService;
  readonly poller: TaskPoller;
}> {
  const tempDir = await createTempDir();
  const configPath = await createFile(
    tempDir,
    "executors.json",
    JSON.stringify([
      {
        command,
        env_allowlist: envAllowlist,
        executor_id: "exec-e2e",
        max_parallelism: 1,
        mcp_tool_bundles: ["implementation_worker"],
        mode: "cli",
        retry_budget: retryBudget,
        target_agent: workerAgentId,
        timeout_seconds: 5,
        working_directory: tempDir,
        ...rawProfileOverrides,
      },
    ]),
  );
  const profiles = loadExecutorProfiles(configPath);
  const runtimeClient = createRuntimeClient();
  const router = new TaskRouter(profiles);
  const executors = new Map(
    profiles.map((profile) => [
      profile.executorId,
      new CliExecutor(profile, envSource, `http://127.0.0.1:${serverPort}`),
    ]),
  );
  const coordinator = new CoordinatorService(
    new TaskClaimer(runtimeClient),
    router,
    executors,
      new TaskExecutionObserver(
        new CoordinationAuditEmitter(runtimeClient, {
          coordinatorAgentId,
        }),
      ),
      new TaskRetryStateReader(runtimeClient),
      new WorkerSessionSelector(runtimeClient),
      new WorkerSessionCloser(runtimeClient),
      {
        claimLeaseSeconds: 30,
      },
    );

  const poller = new TaskPoller(runtimeClient, {
    intervalMs: 10,
    maxBackoffMs: 20,
    onTick: async (tick) => {
      await coordinator.handleTasks(tick.tasks);
    },
  });

  return { coordinator, poller };
}

describe("Coordinator end-to-end integration", () => {
  beforeAll(async () => {
    // Port 0: the OS picks a free port and the mock reports it through
    // baseUrl. Reserving a port and releasing it first races other sockets.
    runtime = startMockRuntimeServer({
      defaultProject,
      httpApiKey: apiKey,
      httpPort: 0,
      taskEvidenceGateProjects: [],
    });
    serverPort = Number(new URL(runtime.baseUrl).port);

    coordinatorToken = (
      await runtime.createAgent({
        agentId: coordinatorAgentId,
        scopes: ["tasks:read", "tasks:write", "events:read", "events:write", "forward_identity"],
      })
    ).token;
    workerToken = (
      await runtime.createAgent({
        agentId: workerAgentId,
        scopes: ["tasks:write", "events:write"],
      })
    ).token;
  });

  afterEach(async () => {
    await Promise.all(
      [...tempDirs].map(async (dir) => {
        tempDirs.delete(dir);
        await rm(dir, { force: true, recursive: true });
      }),
    );
  });

  afterAll(async () => {
    await runtime?.shutdown();
  });

  test("success path claims, dispatches, and completes from Runtime alone", async () => {
    const tempDir = await createTempDir();
    const workerScript = await createFile(
      tempDir,
      "worker-success.sh",
      [
        "#!/bin/sh",
        "curl -sS -X PATCH \"$WORKER_RUNTIME_URL/api/v1/tasks/$DATACORE_TASK_ID\" \\",
        "  -H \"Authorization: Bearer $WORKER_RUNTIME_TOKEN\" \\",
        "  -H \"Content-Type: application/json\" \\",
        "  -d '{\"content\":\"completed by worker\",\"project\":\"'\"$DATACORE_TASK_PROJECT\"'\",\"source\":\"" + workerAgentId + "\",\"status\":\"completed\"}' >/dev/null",
        "printf 'completed:%s' \"$DATACORE_TASK_ID\"",
        "",
      ].join("\n"),
    );
    const taskId = `e2e-success-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "Success e2e task");

    const { poller } = await buildCoordinator(
      [workerScript],
      ["WORKER_RUNTIME_URL", "WORKER_RUNTIME_TOKEN"],
      {
        WORKER_RUNTIME_TOKEN: workerToken,
        WORKER_RUNTIME_URL: `http://127.0.0.1:${serverPort}`,
      },
    );

    await poller.pollOnce();

    const claimedEvent = findByTaskId(await listEvents("coordination_claimed"), taskId);
    const dispatchedEvent = findByTaskId(await listEvents("coordination_dispatched"), taskId);
    const completedEvent = findByTaskId(await listEvents("task_complete"), taskId);

    expect(claimedEvent).toBeDefined();
    expect(dispatchedEvent).toBeDefined();
    expect(completedEvent?.source).toBe(workerAgentId);
    expect(completedEvent?.context?.status).toBe("completed");
  });

  test("memory compression work task exposes filters to the worker and records Runtime evidence", async () => {
    const tempDir = await createTempDir();
    const workerScript = await createFile(
      tempDir,
      "memory-compression-worker.sh",
      [
        "#!/bin/sh",
        "python3 - <<'PY'",
        "import json",
        "import os",
        "context = json.loads(os.environ['DATACORE_TASK_CONTEXT_JSON'])",
        "assert os.environ['DATACORE_TASK_TYPE'] == 'memory.compression'",
        "assert context['memory_compression']['origin_session_id'] == 'mem-session-1'",
        "assert context['memory_compression']['retrieval'] == 'memory'",
        "assert context['memory_compression']['event_ids'] == ['event-alpha', 'event-beta']",
        "PY",
        "briefing=$(curl -sS -X POST \"$WORKER_RUNTIME_URL/api/v1/events\" -H \"Authorization: Bearer $WORKER_RUNTIME_TOKEN\" -H \"Content-Type: application/json\" -d '{\"content\":\"Compressed mem-session-1 into a worker-owned session briefing.\",\"source\":\"memory-compression-worker\",\"type\":\"session_briefing\",\"project\":\"'\"$DATACORE_TASK_PROJECT\"'\",\"context\":{\"memory_kind\":\"session_briefing\",\"compression_source\":\"worker\",\"origin_session_id\":\"mem-session-1\",\"summary_of_event_ids\":[\"event-alpha\",\"event-beta\"],\"task_id\":\"'\"$DATACORE_TASK_ID\"'\",\"phase\":\"implementation\",\"redaction_state\":\"redacted\"}}')",
        "briefing_id=$(python3 -c 'import json,sys; print(json.load(sys.stdin)[\"event_id\"])' <<EOF",
        "$briefing",
        "EOF",
        ")",
        "curl -sS -X PATCH \"$WORKER_RUNTIME_URL/api/v1/tasks/$DATACORE_TASK_ID\" -H \"Authorization: Bearer $WORKER_RUNTIME_TOKEN\" -H \"Content-Type: application/json\" -d '{\"content\":\"memory compression task completed\",\"project\":\"'\"$DATACORE_TASK_PROJECT\"'\",\"source\":\"memory-compression-worker\",\"status\":\"completed\",\"context\":{\"phase\":\"implementation\",\"evidence\":[\"memory_compression_event:'\"$briefing_id\"'\"]}}' >/dev/null",
        "printf 'compressed:%s' \"$briefing_id\"",
        "",
      ].join("\n"),
    );
    const taskId = `e2e-memory-compress-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "Compress captured memory observations", {
      context: {
        memory_compression: {
          event_ids: ["event-alpha", "event-beta"],
          origin_session_id: "mem-session-1",
          retrieval: "memory",
        },
        phase: "implementation",
        required_evidence: ["memory_compression_event"],
      },
      phase: "implementation",
      taskType: "memory.compression",
    });

    const { poller } = await buildCoordinator(
      [workerScript],
      ["WORKER_RUNTIME_URL", "WORKER_RUNTIME_TOKEN"],
      {
        WORKER_RUNTIME_TOKEN: workerToken,
        WORKER_RUNTIME_URL: `http://127.0.0.1:${serverPort}`,
      },
      3,
      {
        task_types: ["memory.compression"],
      },
    );

    await poller.pollOnce();

    const dispatchedEvent = findByTaskId(await listEvents("coordination_dispatched"), taskId);
    const completedEvent = findByTaskId(await listEvents("task_complete"), taskId);
    const briefingEvent = findByTaskId(await listEvents("session_briefing"), taskId);

    expect(dispatchedEvent?.context?.target_agent).toBe(workerAgentId);
    expect(completedEvent?.context?.status).toBe("completed");
    expect((completedEvent?.context?.evidence as readonly string[])[0]).toMatch(
      /^memory_compression_event:/,
    );
    expect(briefingEvent?.source).toBe("memory-compression-worker");
    expect(briefingEvent?.context?.compression_source).toBe("worker");
    expect(briefingEvent?.context?.summary_of_event_ids).toEqual(["event-alpha", "event-beta"]);
  });

  test("lifecycle delegate request reroutes dispatch to the requested worker", async () => {
    const tempDir = await createTempDir();
    const workerScript = await createFile(
      tempDir,
      "worker-delegate.sh",
      [
        "#!/bin/sh",
        "curl -sS -X PATCH \"$WORKER_RUNTIME_URL/api/v1/tasks/$DATACORE_TASK_ID\" \\",
        "  -H \"Authorization: Bearer $WORKER_RUNTIME_TOKEN\" \\",
        "  -H \"Content-Type: application/json\" \\",
        "  -d '{\"content\":\"delegate completed\",\"project\":\"'\"$DATACORE_TASK_PROJECT\"'\",\"source\":\"" + workerAgentId + "\",\"status\":\"completed\"}' >/dev/null",
        "printf 'delegated:%s' \"$DATACORE_TASK_ID\"",
        "",
      ].join("\n"),
    );
    const taskId = `e2e-delegate-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "Delegate e2e task", {
      assignedTo: "legacy-worker",
    });
    await seedTaskActionRequest({
      action: "delegate",
      requestedAssignedTo: workerAgentId,
      taskId,
    });

    const { poller } = await buildCoordinator(
      [workerScript],
      ["WORKER_RUNTIME_URL", "WORKER_RUNTIME_TOKEN"],
      {
        WORKER_RUNTIME_TOKEN: workerToken,
        WORKER_RUNTIME_URL: `http://127.0.0.1:${serverPort}`,
      },
    );

    await poller.pollOnce();

    const dispatchedEvent = findByTaskId(await listEvents("coordination_dispatched"), taskId);
    const completedEvent = findByTaskId(await listEvents("task_complete"), taskId);

    expect(dispatchedEvent?.source).toBe(workerAgentId);
    expect(dispatchedEvent?.context?.target_agent).toBe(workerAgentId);
    expect(completedEvent?.source).toBe(workerAgentId);
  });

  test("no eligible worker state escalates visibly through Runtime", async () => {
    const tempDir = await createTempDir();
    const workerScript = await createFile(
      tempDir,
      "worker-unused.sh",
      [
        "#!/bin/sh",
        "exit 0",
        "",
      ].join("\n"),
    );
    const taskId = `e2e-no-worker-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "No worker available", {
      assignedTo: null,
      phase: "implementation",
    });

    const { poller } = await buildCoordinator(
      [workerScript],
      ["WORKER_RUNTIME_URL", "WORKER_RUNTIME_TOKEN"],
      {
        WORKER_RUNTIME_TOKEN: workerToken,
        WORKER_RUNTIME_URL: `http://127.0.0.1:${serverPort}`,
      },
    );

    await poller.pollOnce();

    const escalatedEvent = findByTaskId(await listEvents("coordination_escalated"), taskId);
    const blockedEvent = findByTaskId(await listEvents("task_block"), taskId);
    const task = await readTask(taskId);
    expect(escalatedEvent?.context?.escalation_reason).toBe(
      "No registered workers are available in Datacore.",
    );
    expect(escalatedEvent?.context?.dispatch_rationale_code).toBe("wake_readiness_blocked");
    expect(escalatedEvent?.context?.dispatch_rationale_detail).toBe(
      "No registered workers are available in Datacore.",
    );
    expect(blockedEvent?.context?.escalation_reason).toBe(
      "No registered workers are available in Datacore.",
    );
    expect(task.status).toBe("blocked");
  });

  test("unmatched executor routes block the task with the route cause", async () => {
    const tempDir = await createTempDir();
    const workerScript = await createFile(tempDir, "worker-unused.sh", "#!/bin/sh\nexit 0\n");
    const taskId = `e2e-route-unmatched-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "Route-unmatched e2e task", {
      assignedTo: "registered-but-unroutable-worker",
      phase: "implementation",
    });

    const { poller } = await buildCoordinator(
      [workerScript],
      ["WORKER_RUNTIME_URL", "WORKER_RUNTIME_TOKEN"],
      {
        WORKER_RUNTIME_TOKEN: workerToken,
        WORKER_RUNTIME_URL: `http://127.0.0.1:${serverPort}`,
      },
    );

    await poller.pollOnce();

    const escalatedEvent = findByTaskId(await listEvents("coordination_escalated"), taskId);
    const blockedEvent = findByTaskId(await listEvents("task_block"), taskId);
    const task = await readTask(taskId);
    expect(escalatedEvent?.context?.escalation_reason).toContain(
      'No executor profile matched task',
    );
    expect(escalatedEvent?.context?.escalation_reason).toContain(
      'registered-but-unroutable-worker',
    );
    expect(escalatedEvent?.context?.dispatch_rationale_code).toBe("route_not_found");
    expect(String(escalatedEvent?.context?.dispatch_rationale_detail)).toContain(
      'No executor profile matched task',
    );
    expect(escalatedEvent?.context?.dispatch_rationale_target_agent).toBe(
      'registered-but-unroutable-worker',
    );
    expect(escalatedEvent?.context?.dispatch_rationale_remediation).toMatchObject({
      remediation_kind: "executor_profile_zero_match",
      registered_profiles_in_project: expect.any(Array),
    });
    expect(blockedEvent?.context?.escalation_reason).toBe(
      escalatedEvent?.context?.escalation_reason,
    );
    expect(
      (blockedEvent?.context?.metadata as Record<string, unknown> | undefined)
        ?.coordinator_dispatch,
    ).toMatchObject({
      remediation: {
        remediation_kind: "executor_profile_zero_match",
        registered_profiles_in_project: expect.any(Array),
      },
    });
    expect(blockedEvent?.context?.remediation).toBeUndefined();
    expect(task.status).toBe("blocked");
  });

  test("review verdict requesting rework completes the review task and reopens the reviewed task", async () => {
    const tempDir = await createTempDir();
    const workerScript = await createFile(tempDir, "worker-unused.sh", "#!/bin/sh\nexit 0\n");
    const implementationTaskId = `e2e-review-rework-impl-${randomUUID().slice(0, 8)}`;
    const reviewTaskId = `e2e-review-rework-review-${randomUUID().slice(0, 8)}`;

    await seedTask(implementationTaskId, "Implementation ready for review", {
      context: { required_evidence: [] },
      phase: "implementation",
    });
    const completedImplementation = await request(`/api/v1/tasks/${implementationTaskId}`, apiKey, {
      body: JSON.stringify({
        content: "implementation finished",
        context: {
          phase: "implementation",
        },
        project: defaultProject,
        source: workerAgentId,
        status: "completed",
      }),
      method: "PATCH",
    });
    expect(completedImplementation.status).toBe(200);

    await seedTask(reviewTaskId, "Review the finished implementation", {
      assignedTo: "reviewer-1",
      phase: "review",
      reviewFor: implementationTaskId,
    });
    await seedTaskReviewVerdict({
      content: "Please add another retry-path test before closing this out.",
      evidence: ["review_note"],
      reviewFor: implementationTaskId,
      taskId: reviewTaskId,
      verdict: "rework_requested",
    });

    const { poller } = await buildCoordinator([workerScript], [], {});
    await poller.pollOnce();

    const reviewCompleted = findByTaskId(await listEvents("task_complete"), reviewTaskId);
    const implementationTask = await readTask(implementationTaskId);
    // Rework is a fresh task forked from the review; the Runtime refuses
    // moving a completed implementation back to rework (status-regression
    // guard), so the implementation is left as history.
    const reworkTask = await readTask(`${reviewTaskId}-rework`);

    expect(reviewCompleted?.context?.status).toBe("completed");
    expect(reviewCompleted?.context?.review_for).toBe(implementationTaskId);
    expect(reworkTask.status).toBe("created");
    expect(reworkTask.phase).toBe("rework");
    expect(reworkTask.rework_of).toBe(reviewTaskId);
    expect(implementationTask.phase).not.toBe("rework");
    expect(implementationTask.status).not.toBe("rework");
  });

  test("review verdict approval completes the review task and moves the reviewed task to close", async () => {
    const tempDir = await createTempDir();
    const workerScript = await createFile(tempDir, "worker-unused.sh", "#!/bin/sh\nexit 0\n");
    const implementationTaskId = `e2e-review-approve-impl-${randomUUID().slice(0, 8)}`;
    const reviewTaskId = `e2e-review-approve-review-${randomUUID().slice(0, 8)}`;

    await seedTask(implementationTaskId, "Implementation ready for approval", {
      context: { required_evidence: [] },
      phase: "implementation",
    });
    const completedImplementation = await request(`/api/v1/tasks/${implementationTaskId}`, apiKey, {
      body: JSON.stringify({
        content: "implementation finished",
        context: {
          phase: "implementation",
        },
        project: defaultProject,
        source: workerAgentId,
        status: "completed",
      }),
      method: "PATCH",
    });
    expect(completedImplementation.status).toBe(200);

    await seedTask(reviewTaskId, "Review and approve the finished implementation", {
      assignedTo: "reviewer-1",
      phase: "review",
      reviewFor: implementationTaskId,
    });
    await seedTaskReviewVerdict({
      content: "Looks good to ship.",
      evidence: ["review_note", "approval_link"],
      reviewFor: implementationTaskId,
      taskId: reviewTaskId,
      verdict: "approved",
    });

    const { poller } = await buildCoordinator([workerScript], [], {});
    await poller.pollOnce();

    const reviewCompleted = findByTaskId(await listEvents("task_complete"), reviewTaskId);
    const implementationTask = await readTask(implementationTaskId);
    // Approval forks a close task (a front-door-owned phase); the completed
    // implementation is not moved back into the runnable lane.
    const closeTask = await readTask(`${implementationTaskId}-close`);

    expect(reviewCompleted?.context?.status).toBe("completed");
    expect(reviewCompleted?.context?.review_for).toBe(implementationTaskId);
    expect(closeTask.status).toBe("created");
    expect(closeTask.phase).toBe("close");
    expect(implementationTask.status).toBe("completed");
    expect(implementationTask.phase).toBe("implementation");
  });

  test("review verdict escalation blocks the review task and records explicit Runtime escalation", async () => {
    const tempDir = await createTempDir();
    const workerScript = await createFile(tempDir, "worker-unused.sh", "#!/bin/sh\nexit 0\n");
    const implementationTaskId = `e2e-review-escalate-impl-${randomUUID().slice(0, 8)}`;
    const reviewTaskId = `e2e-review-escalate-review-${randomUUID().slice(0, 8)}`;

    await seedTask(implementationTaskId, "Implementation pending escalation review", {
      context: { required_evidence: [] },
      phase: "implementation",
    });
    const completedImplementation = await request(`/api/v1/tasks/${implementationTaskId}`, apiKey, {
      body: JSON.stringify({
        content: "implementation finished",
        context: {
          phase: "implementation",
        },
        project: defaultProject,
        source: workerAgentId,
        status: "completed",
      }),
      method: "PATCH",
    });
    expect(completedImplementation.status).toBe(200);

    await seedTask(reviewTaskId, "Escalation review task", {
      assignedTo: "reviewer-1",
      phase: "review",
      reviewFor: implementationTaskId,
    });
    await seedTaskReviewVerdict({
      content: "This needs human escalation before the loop can continue.",
      reviewFor: implementationTaskId,
      taskId: reviewTaskId,
      verdict: "escalated",
    });

    const { poller } = await buildCoordinator([workerScript], [], {});
    await poller.pollOnce();

    const reviewBlocked = findByTaskId(await listEvents("task_block"), reviewTaskId);
    const escalatedEvent = findByTaskId(await listEvents("coordination_escalated"), reviewTaskId);
    const reviewTask = await readTask(reviewTaskId);

    expect(reviewBlocked?.context?.status).toBe("blocked");
    expect(reviewBlocked?.context?.review_for).toBe(implementationTaskId);
    expect(escalatedEvent?.context?.escalation_reason).toBe(
      `Review task ${reviewTaskId} escalated follow-through for ${implementationTaskId}.`,
    );
    expect(reviewTask.status).toBe("blocked");
    expect(reviewTask.phase).toBe("review");
  });

  test("resume_if_possible reuses an active worker session and records resumed dispatch evidence", async () => {
    const session = await seedWorkerSession({
      externalSessionId: "codex-session-123",
      state: "active",
      tool: "codex",
    });
    const tempDir = await createTempDir();
    const workerScript = await createFile(
      tempDir,
      "worker-resume.sh",
      [
        "#!/bin/sh",
        "test \"${DATACORE_SESSION_DISPATCH_MODE:-}\" = \"resumed\"",
        "test \"${DATACORE_EXTERNAL_SESSION_ID:-}\" = \"codex-session-123\"",
        "test \"${DATACORE_WORKER_SESSION_EVENT_ID:-}\" = \"" + session.eventId + "\"",
        "test \"${DATACORE_WORKER_TOOL:-}\" = \"codex\"",
        "curl -sS -X PATCH \"$WORKER_RUNTIME_URL/api/v1/tasks/$DATACORE_TASK_ID\" \\",
        "  -H \"Authorization: Bearer $WORKER_RUNTIME_TOKEN\" \\",
        "  -H \"Content-Type: application/json\" \\",
        "  -d '{\"content\":\"completed by resumed worker\",\"project\":\"'\"$DATACORE_TASK_PROJECT\"'\",\"source\":\"" + workerAgentId + "\",\"status\":\"completed\"}' >/dev/null",
        "printf 'resumed:%s' \"$DATACORE_EXTERNAL_SESSION_ID\"",
        "",
      ].join("\n"),
    );
    const taskId = `e2e-resume-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "Resume e2e task");

    const { poller } = await buildCoordinator(
      [workerScript],
      ["WORKER_RUNTIME_URL", "WORKER_RUNTIME_TOKEN"],
      {
        WORKER_RUNTIME_TOKEN: workerToken,
        WORKER_RUNTIME_URL: `http://127.0.0.1:${serverPort}`,
      },
      3,
      {
        session_policy: "resume_if_possible",
        worker_tool: "codex",
      },
    );

    await poller.pollOnce();

    const dispatchedEvent = findByTaskId(await listEvents("coordination_dispatched"), taskId);
    const completedEvent = findByTaskId(await listEvents("task_complete"), taskId);

    expect(dispatchedEvent?.context?.session_dispatch_mode).toBe("resumed");
    expect(dispatchedEvent?.context?.external_session_id).toBe("codex-session-123");
    expect(dispatchedEvent?.context?.worker_session_event_id).toBe(session.eventId);
    expect(dispatchedEvent?.context?.worker_tool).toBe("codex");
    expect(completedEvent?.context?.status).toBe("completed");
  });

  test("resume_if_possible falls back to new_session when no worker session exists", async () => {
    const tempDir = await createTempDir();
    const workerScript = await createFile(
      tempDir,
      "worker-new-session.sh",
      [
        "#!/bin/sh",
        "test \"${DATACORE_SESSION_DISPATCH_MODE:-}\" = \"new_session\"",
        "test \"${DATACORE_SESSION_FALLBACK_REASON:-}\" = \"missing_session\"",
        "test \"${DATACORE_EXTERNAL_SESSION_ID-unset}\" = \"unset\"",
        "test \"${DATACORE_WORKER_TOOL:-}\" = \"codex-missing\"",
        "curl -sS -X PATCH \"$WORKER_RUNTIME_URL/api/v1/tasks/$DATACORE_TASK_ID\" \\",
        "  -H \"Authorization: Bearer $WORKER_RUNTIME_TOKEN\" \\",
        "  -H \"Content-Type: application/json\" \\",
        "  -d '{\"content\":\"completed by new session worker\",\"project\":\"'\"$DATACORE_TASK_PROJECT\"'\",\"source\":\"" + workerAgentId + "\",\"status\":\"completed\"}' >/dev/null",
        "printf 'new-session'",
        "",
      ].join("\n"),
    );
    const taskId = `e2e-new-session-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "New-session fallback e2e task");

    const { poller } = await buildCoordinator(
      [workerScript],
      ["WORKER_RUNTIME_URL", "WORKER_RUNTIME_TOKEN"],
      {
        WORKER_RUNTIME_TOKEN: workerToken,
        WORKER_RUNTIME_URL: `http://127.0.0.1:${serverPort}`,
      },
      3,
      {
        session_policy: "resume_if_possible",
        worker_tool: "codex-missing",
      },
    );

    await poller.pollOnce();

    const dispatchedEvent = findByTaskId(await listEvents("coordination_dispatched"), taskId);
    expect(dispatchedEvent?.context?.session_dispatch_mode).toBe("new_session");
    expect(dispatchedEvent?.context?.session_fallback_reason).toBe("missing_session");
    expect(dispatchedEvent?.context?.worker_tool).toBe("codex-missing");
    expect(dispatchedEvent?.context?.external_session_id).toBeUndefined();
  });

  test("resume_if_possible falls back to new_session when the latest worker session is stale", async () => {
    await seedWorkerSession({
      externalSessionId: "codex-session-stale",
      state: "stale",
      tool: "codex-stale",
    });
    const tempDir = await createTempDir();
    const workerScript = await createFile(
      tempDir,
      "worker-stale-session.sh",
      [
        "#!/bin/sh",
        "test \"${DATACORE_SESSION_DISPATCH_MODE:-}\" = \"new_session\"",
        "test \"${DATACORE_SESSION_FALLBACK_REASON:-}\" = \"stale_session\"",
        "test \"${DATACORE_WORKER_TOOL:-}\" = \"codex-stale\"",
        "test \"${DATACORE_EXTERNAL_SESSION_ID-unset}\" = \"unset\"",
        "curl -sS -X PATCH \"$WORKER_RUNTIME_URL/api/v1/tasks/$DATACORE_TASK_ID\" \\",
        "  -H \"Authorization: Bearer $WORKER_RUNTIME_TOKEN\" \\",
        "  -H \"Content-Type: application/json\" \\",
        "  -d '{\"content\":\"completed after stale fallback\",\"project\":\"'\"$DATACORE_TASK_PROJECT\"'\",\"source\":\"" + workerAgentId + "\",\"status\":\"completed\"}' >/dev/null",
        "printf 'stale-fallback'",
        "",
      ].join("\n"),
    );
    const taskId = `e2e-stale-session-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "Stale-session fallback e2e task");

    const { poller } = await buildCoordinator(
      [workerScript],
      ["WORKER_RUNTIME_URL", "WORKER_RUNTIME_TOKEN"],
      {
        WORKER_RUNTIME_TOKEN: workerToken,
        WORKER_RUNTIME_URL: `http://127.0.0.1:${serverPort}`,
      },
      3,
      {
        session_policy: "resume_if_possible",
        worker_tool: "codex-stale",
      },
    );

    await poller.pollOnce();

    const dispatchedEvent = findByTaskId(await listEvents("coordination_dispatched"), taskId);
    expect(dispatchedEvent?.context?.session_dispatch_mode).toBe("new_session");
    expect(dispatchedEvent?.context?.session_fallback_reason).toBe("stale_session");
    expect(dispatchedEvent?.context?.worker_tool).toBe("codex-stale");
  });

  test("worker Runtime target mismatch is refused before dispatch and blocks visibly", async () => {
    const tempDir = await createTempDir();
    const workerScript = await createFile(
      tempDir,
      "worker-should-not-run.sh",
      "#!/bin/sh\nprintf 'should-not-run'\n",
    );
    const taskId = `e2e-mcp-target-mismatch-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "MCP target mismatch e2e task");

    const { poller } = await buildCoordinator(
      [workerScript],
      ["WORKER_RUNTIME_URL"],
      {
        WORKER_RUNTIME_URL: "http://127.0.0.1:59999",
      },
      1,
    );
    await poller.pollOnce();

    const failedEvent = findByTaskId(await listEvents("coordination_failed"), taskId);
    const escalatedEvent = findByTaskId(await listEvents("coordination_escalated"), taskId);
    const blockedEvent = findByTaskId(await listEvents("task_block"), taskId);
    const task = await readTask(taskId);

    expect(failedEvent?.context?.failure_class).toBe("worker_mcp_target_mismatch");
    expect(escalatedEvent?.context?.escalation_reason).toBe(
      "worker_mcp_target_mismatch",
    );
    expect(blockedEvent?.context?.escalation_reason).toBe("worker_mcp_target_mismatch");
    expect(task.status).toBe("blocked");
  });

  test("silent successful worker exits are treated as stalled execution", async () => {
    const tempDir = await createTempDir();
    const workerScript = await createFile(tempDir, "worker-silent.sh", "#!/bin/sh\nexit 0\n");
    const taskId = `e2e-silent-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "Silent worker e2e task");

    const { poller } = await buildCoordinator([workerScript], [], {}, 1);
    await poller.pollOnce();

    const failedEvent = findByTaskId(await listEvents("coordination_failed"), taskId);
    const escalatedEvent = findByTaskId(await listEvents("coordination_escalated"), taskId);
    const blockedEvent = findByTaskId(await listEvents("task_block"), taskId);
    const task = await readTask(taskId);

    expect(failedEvent?.context?.failure_class).toBe("executor_silent_success");
    expect(escalatedEvent?.context?.escalation_reason).toBe("executor_silent_success");
    expect(blockedEvent?.context?.escalation_reason).toBe("executor_silent_success");
    expect(task.status).toBe("blocked");
  });

  test("failure path claims, dispatches, fails, and escalates from Runtime alone", async () => {
    const tempDir = await createTempDir();
    const workerScript = await createFile(tempDir, "worker-fail.sh", "#!/bin/sh\nexit 9\n");
    const taskId = `e2e-failure-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "Failure e2e task");

    const { poller } = await buildCoordinator([workerScript], [], {}, 1);
    await poller.pollOnce();

    const claimedEvent = findByTaskId(await listEvents("coordination_claimed"), taskId);
    const dispatchedEvent = findByTaskId(await listEvents("coordination_dispatched"), taskId);
    const failedEvent = findByTaskId(await listEvents("coordination_failed"), taskId);
    const escalatedEvent = findByTaskId(await listEvents("coordination_escalated"), taskId);

    expect(claimedEvent).toBeDefined();
    expect(dispatchedEvent).toBeDefined();
    expect(failedEvent?.context?.failure_class).toBe("executor_exit_nonzero");
    expect(escalatedEvent?.context?.escalation_reason).toBe("executor_exit_nonzero");
  });

  test("timeout path claims, dispatches, times out, and escalates from Runtime alone", async () => {
    const tempDir = await createTempDir();
    const workerScript = await createFile(
      tempDir,
      "worker-timeout.sh",
      "#!/bin/sh\nwhile :; do :; done\n",
    );
    const taskId = `e2e-timeout-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "Timeout e2e task");

    const { poller } = await buildCoordinator([workerScript], [], {}, 1, {
      timeout_seconds: 1,
    });
    await poller.pollOnce();

    const claimedEvent = findByTaskId(await listEvents("coordination_claimed"), taskId);
    const dispatchedEvent = findByTaskId(await listEvents("coordination_dispatched"), taskId);
    const failedEvent = findByTaskId(await listEvents("coordination_failed"), taskId);
    const escalatedEvent = findByTaskId(await listEvents("coordination_escalated"), taskId);

    expect(claimedEvent).toBeDefined();
    expect(dispatchedEvent).toBeDefined();
    expect(failedEvent?.context?.failure_class).toBe("executor_timeout");
    expect(escalatedEvent?.context?.escalation_reason).toBe("executor_timeout");
  });

  test("bounded retry escalates only after budget exhaustion and task rework resets the budget", async () => {
    const tempDir = await createTempDir();
    const workerScript = await createFile(
      tempDir,
      "worker-retry-fail.sh",
      "#!/bin/sh\nexit 7\n",
    );
    const taskId = `e2e-retry-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "Retry budget e2e task");

    const { poller } = await buildCoordinator([workerScript], [], {}, 2);

    await poller.pollOnce();

    let failedEvents = listTaskEventsByType(await listEvents("coordination_failed"), taskId);
    let escalatedEvents = listTaskEventsByType(await listEvents("coordination_escalated"), taskId);

    expect(failedEvents).toHaveLength(1);
    expect(failedEvents[0]?.context?.attempt).toBe(1);
    expect(escalatedEvents).toHaveLength(0);

    await poller.pollOnce();

    failedEvents = listTaskEventsByType(await listEvents("coordination_failed"), taskId);
    escalatedEvents = listTaskEventsByType(await listEvents("coordination_escalated"), taskId);

    expect(failedEvents).toHaveLength(2);
    expect(failedEvents[1]?.context?.attempt).toBe(2);
    expect(escalatedEvents).toHaveLength(1);
    expect(escalatedEvents[0]?.context?.escalation_reason).toBe("executor_exit_nonzero");

    await poller.pollOnce();

    failedEvents = listTaskEventsByType(await listEvents("coordination_failed"), taskId);
    expect(failedEvents).toHaveLength(2);

    // Moving the escalated (blocked) task back to rework is refused, as it is
    // by the real Runtime's status-regression guard -- the mock now enforces
    // it. Retrying means a fresh task, which starts with a fresh budget.
    const resetResponse = await request(`/api/v1/tasks/${taskId}`, apiKey, {
      body: JSON.stringify({
        content: "operator reset after escalation",
        source: "operator",
        status: "rework",
      }),
      method: "PATCH",
    });
    expect(resetResponse.status).toBe(422);

    const freshTaskId = `${taskId}-fresh`;
    await seedTask(freshTaskId, "Retry budget e2e task, fresh attempt");
    await poller.pollOnce();

    const freshFailures = listTaskEventsByType(await listEvents("coordination_failed"), freshTaskId);
    expect(freshFailures).toHaveLength(1);
    expect(freshFailures[0]?.context?.attempt).toBe(1);
  });

  test("Lever B end-to-end: routine dispatch escalates to complex via the watchdog and completes on retry", async () => {
    // Sub-phase 4 of Lever B (token-spend roadmap). Wires the full
    // loop end-to-end against a real Coordinator poll cycle + a real
    // worker subprocess + the actual CoordinationEscalationWatchdog,
    // all against the same mock Runtime:
    //
    //   1. Operator seeds a task with context.task_complexity=routine.
    //   2. Coordinator polls, dispatches. The CLI executor exposes
    //      DATACORE_TASK_CONTEXT_JSON to the worker — including
    //      task_complexity=routine, since task_complexity is not in
    //      TRANSIENT_TASK_CONTEXT_KEYS and so survives the
    //      mapRuntimeTask -> CoordinatorTask.context -> env path.
    //   3. The worker reads task_complexity. On 'routine' it emits
    //      a task_update with status=blocked plus the escalation
    //      signal context (escalation_requested=true,
    //      original_complexity="routine", escalation_reason=<sentence>).
    //   4. The CoordinationEscalationWatchdog runs one tick, finds
    //      the blocked task with the escalation signal, writes a
    //      coordination_recovered event with task_complexity=complex,
    //      retires the task and forks <task>-retry-1 with
    //      context.task_complexity=complex.
    //   5. Coordinator polls again, picks up the rework task,
    //      dispatches. The same worker script now sees
    //      task_complexity=complex in DATACORE_TASK_CONTEXT_JSON.
    //   6. On 'complex' the worker emits task_complete and exits 0.
    //
    // Anything wrong in the context propagation, the watchdog
    // logic, or the re-dispatch shape shows up as a non-completed
    // task at the end of this test.
    const tempDir = await createTempDir();
    const workerScript = await createFile(
      tempDir,
      "lever-b-worker.sh",
      [
        "#!/bin/sh",
        "set -e",
        "# Worker behaviour is driven entirely by task_complexity:",
        "#   - 'routine' -> emit the escalation signal and block",
        "#   - anything else (including 'complex') -> complete",
        "complexity=$(python3 -c 'import json,os; print(json.loads(os.environ[\"DATACORE_TASK_CONTEXT_JSON\"]).get(\"task_complexity\",\"\"))')",
        "if [ \"$complexity\" = \"routine\" ]; then",
        "  curl -sS -X PATCH \"$WORKER_RUNTIME_URL/api/v1/tasks/$DATACORE_TASK_ID\" \\",
        "    -H \"Authorization: Bearer $WORKER_RUNTIME_TOKEN\" \\",
        "    -H \"Content-Type: application/json\" \\",
        "    -d '{\"content\":\"Routine tier cannot handle this task; requesting escalation.\",\"source\":\"" + workerAgentId + "\",\"status\":\"blocked\",\"context\":{\"escalation_requested\":true,\"original_complexity\":\"routine\",\"escalation_reason\":\"Need extended reasoning to complete this synthetic Lever B e2e task.\"}}' >/dev/null",
        "  printf 'escalation-requested:%s' \"$DATACORE_TASK_ID\"",
        "  exit 0",
        "fi",
        "curl -sS -X PATCH \"$WORKER_RUNTIME_URL/api/v1/tasks/$DATACORE_TASK_ID\" \\",
        "  -H \"Authorization: Bearer $WORKER_RUNTIME_TOKEN\" \\",
        "  -H \"Content-Type: application/json\" \\",
        "  -d '{\"content\":\"Completed at premium tier after escalation.\",\"project\":\"'\"$DATACORE_TASK_PROJECT\"'\",\"source\":\"" + workerAgentId + "\",\"status\":\"completed\"}' >/dev/null",
        "printf 'completed-after-escalation:%s' \"$DATACORE_TASK_ID\"",
        "",
      ].join("\n"),
    );
    const taskId = `e2e-lever-b-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "Routine task that needs escalation", {
      context: { task_complexity: "routine" },
    });

    const { poller } = await buildCoordinator(
      [workerScript],
      ["WORKER_RUNTIME_URL", "WORKER_RUNTIME_TOKEN"],
      {
        WORKER_RUNTIME_TOKEN: workerToken,
        WORKER_RUNTIME_URL: `http://127.0.0.1:${serverPort}`,
      },
    );

    // === Tick 1: routine dispatch -> worker emits escalation signal ===
    await poller.pollOnce();

    const taskAfterRoutine = await readTask(taskId);
    expect(taskAfterRoutine.status).toBe("blocked");

    const dispatchedEventsAfterRoutine = listTaskEventsByType(
      await listEvents("coordination_dispatched"),
      taskId,
    );
    expect(dispatchedEventsAfterRoutine).toHaveLength(1);

    // The worker calls update_task with status=blocked, which the
    // Runtime turns into a task_block event (not a task_update —
    // taskEventTypeForStatus maps the blocked status). The
    // watchdog's ESCALATION_SIGNAL_EVENT_TYPES therefore needs to
    // include task_block. Assertion mirrors that contract.
    const blockedTaskEvents = (await listEvents("task_block"))
      .filter((event) => event.context?.task_id === taskId)
      .filter((event) => event.context?.escalation_requested === true);
    expect(blockedTaskEvents).toHaveLength(1);
    expect(blockedTaskEvents[0]?.context?.original_complexity).toBe("routine");
    expect(typeof blockedTaskEvents[0]?.context?.escalation_reason).toBe("string");

    // === Watchdog tick: detect escalation signal and requeue as complex ===
    const watchdog = new CoordinationEscalationWatchdog(
      createRuntimeClient(),
      {
        coordinatorAgentId,
        enabled: true,
        maxAttempts: 1,
        project: defaultProject,
        scanLimit: 50,
      },
    );
    await watchdog.scheduleOnce();

    // The watchdog records its requeue as coordination_recovered; the real
    // Runtime refused it as coordination_escalated, which requires a lease.
    const escalatedEvents = listTaskEventsByType(
      await listEvents("coordination_recovered"),
      taskId,
    );
    expect(escalatedEvents).toHaveLength(1);
    expect(escalatedEvents[0]?.context?.task_complexity).toBe("complex");
    expect(escalatedEvents[0]?.context?.datacore_escalation_attempt).toBe(1);
    expect(escalatedEvents[0]?.context?.target_agent).toBe(workerAgentId);

    // The escalated task is retired and a retry is forked at the complex
    // tier; moving it back to rework is refused by the Runtime's
    // status-regression guard, which the mock now enforces.
    const retryTaskId = `${taskId}-retry-1`;
    const taskAfterEscalation = await readTask(taskId);
    expect(taskAfterEscalation.status).toBe("failed");
    const retryTask = await readTask(retryTaskId);
    expect(retryTask.status).toBe("created");
    expect(retryTask.assigned_to).toBe(workerAgentId);

    // === Tick 2: the retry dispatches at complex -> worker completes ===
    await poller.pollOnce();

    const retryAfterComplete = await readTask(retryTaskId);
    expect(retryAfterComplete.status).toBe("completed");

    const completedEvent = findByTaskId(await listEvents("task_complete"), retryTaskId);
    expect(completedEvent).toBeDefined();
    expect(completedEvent?.source).toBe(workerAgentId);

    // Tick 1 dispatched the original at routine, tick 2 the retry at complex.
    const dispatchEvents = await listEvents("coordination_dispatched");
    expect(listTaskEventsByType(dispatchEvents, taskId)).toHaveLength(1);
    expect(listTaskEventsByType(dispatchEvents, retryTaskId)).toHaveLength(1);

    // The retired original is no longer blocked, so a second watchdog tick
    // cannot escalate it again.
    await watchdog.scheduleOnce();
    const escalatedEventsAfterCap = listTaskEventsByType(
      await listEvents("coordination_recovered"),
      taskId,
    );
    expect(escalatedEventsAfterCap).toHaveLength(1);
  });
});
