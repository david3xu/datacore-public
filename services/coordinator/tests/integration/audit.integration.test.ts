import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CoordinationAuditEmitter } from "../../src/audit/emitter.ts";
import { TaskExecutionObserver } from "../../src/audit/observer.ts";
import { TaskClaimer } from "../../src/claimer/service.ts";
import { CliExecutor } from "../../src/executor/cli.ts";
import type { CliExecutorProfile } from "../../src/executor/contract.ts";
import { RuntimeClient, type RuntimeEventEnvelope } from "../../src/runtime/client.ts";
import {
  startMockRuntimeServer,
  type MockRuntimeServer,
} from "@datacore/platform-test-support/mock-runtime";

const apiKey = "coordinator-audit-test-api-key";
const defaultProject = `coordinator-audit-${randomUUID().slice(0, 8)}`;

function projectName(suffix: string): string {
  return `${defaultProject}-${suffix}`;
}
// Bind an ephemeral port and read back what the OS assigned. Guessing a random
// port inside a fixed band collided with real local Runtime instances listening in
// the same range: requests went to a real Runtime, which rejected the mock's token,
// and the suite failed with 401s that read as an auth regression rather than a port
// clash. `runtimeBaseUrl` is assigned once the mock server has bound.
let runtimeBaseUrl = "";
const coordinatorAgentId = `coordinator-${randomUUID().slice(0, 8)}`;
const workerAgentId = `worker-${randomUUID().slice(0, 8)}`;

let runtime: MockRuntimeServer | undefined;
let coordinatorToken = "";
const tempDirs = new Set<string>();

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "datacore-coordinator-audit-"));
  tempDirs.add(dir);
  return dir;
}

async function createScript(directory: string, name: string, body: string): Promise<string> {
  const path = join(directory, name);
  await writeFile(path, body, { mode: 0o755 });
  return path;
}

async function request(path: string, token: string, init?: RequestInit): Promise<Response> {
  return fetch(`${runtimeBaseUrl}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
}

async function seedTask(taskId: string, summary: string, project = defaultProject): Promise<void> {
  const response = await request("/api/v1/tasks", apiKey, {
    body: JSON.stringify({
      assigned_to: workerAgentId,
      project,
      source: "bootstrap",
      summary,
      task_id: taskId,
    }),
    method: "POST",
  });
  expect(response.status).toBe(201);
}

function createRuntimeClient(): RuntimeClient {
  return new RuntimeClient({
    bearerToken: coordinatorToken,
    taskScanLimit: 100,
    url: runtimeBaseUrl,
  });
}

function createEmitter(client: RuntimeClient): CoordinationAuditEmitter {
  return new CoordinationAuditEmitter(client, {
    coordinatorAgentId,
  });
}

async function listProjectEvents(project: string, type: string): Promise<readonly RuntimeEventEnvelope[]> {
  return await createRuntimeClient().listEvents({
    limit: 50,
    project,
    type,
  });
}

function findEventByWorkId(
  events: readonly RuntimeEventEnvelope[],
  workId: string,
): RuntimeEventEnvelope | undefined {
  return events.find((event) => event.context?.work_id === workId);
}

function createExecutorProfile(
  command: readonly string[],
  envAllowlist: readonly string[] = [],
): CliExecutorProfile {
  return {
    command,
    envAllowlist,
    executorId: "exec-audit",
    maxParallelism: 1,
    mcpToolBundles: ["implementation_worker"],
    mode: "cli",
    retryBudget: 3,
    sessionPolicy: "new_session",
    targetAgent: workerAgentId,
    timeoutSeconds: 5,
  };
}

describe("Coordinator audit integration", () => {
  beforeAll(async () => {
    runtime = startMockRuntimeServer({
      defaultProject,
      httpApiKey: apiKey,
      httpPort: 0,
      taskEvidenceGateProjects: [],
    });
    runtimeBaseUrl = runtime.baseUrl;

    coordinatorToken = (
      await runtime.createAgent({
        agentId: coordinatorAgentId,
        scopes: ["tasks:write", "events:write", "events:read", "forward_identity"],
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

  test("claim + dispatch path leaves claimed and dispatched audit evidence in Runtime", async () => {
    const project = projectName(`dispatch-${randomUUID().slice(0, 6)}`);
    const taskId = `audit-dispatch-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "Dispatch-path audit task", project);

    const client = createRuntimeClient();
    const claim = await new TaskClaimer(client).claimTask({ leaseSeconds: 30, project, taskId,
    });
    expect(claim.outcome).toBe("claimed");

    const observer = new TaskExecutionObserver(createEmitter(client));
    await observer.recordDispatched({
      attempt: 1,
      executorId: "exec-audit",
      leaseId: claim.lease!.leaseId,
      project: claim.lease!.project,
      taskId,
      workerAgentId,
    });

    const claimedEvent = findEventByWorkId(
      await listProjectEvents(project, "coordination_claimed"),
      taskId,
    );
    const dispatchedEvent = findEventByWorkId(
      await listProjectEvents(project, "coordination_dispatched"),
      taskId,
    );

    expect(claimedEvent?.source).toBe(coordinatorAgentId);
    expect(claimedEvent?.context?.lease_id).toBe(claim.lease!.leaseId);
    expect(claimedEvent?.context?.attempt).toBe(1);

    expect(dispatchedEvent?.source).toBe(workerAgentId);
    expect(dispatchedEvent?.context?.lease_id).toBe(claim.lease!.leaseId);
    expect(dispatchedEvent?.context?.executor_id).toBe("exec-audit");
    expect(dispatchedEvent?.context?.attempt).toBe(1);
    expect(dispatchedEvent?.context?.dispatch_rationale_code).toBeUndefined();
    expect(dispatchedEvent?.context?.authenticated_agent_id).toBe(coordinatorAgentId);
    expect(dispatchedEvent?.context?.forwarded_agent_id).toBe(workerAgentId);
    expect(dispatchedEvent?.context?.proxy_agent).toBe(coordinatorAgentId);
    expect(dispatchedEvent?.context?.effective_agent).toBe(workerAgentId);
  });

  test("dispatch carries task_brief_event_id under metadata.coordinator_dispatch (ADR 0022 Phase B)", async () => {
    const project = projectName(`brief-${randomUUID().slice(0, 6)}`);
    const taskId = `audit-brief-${randomUUID().slice(0, 8)}`;
    const briefEventId = randomUUID();
    await seedTask(taskId, "Brief-threading audit task", project);

    const client = createRuntimeClient();
    const claim = await new TaskClaimer(client).claimTask({
      leaseSeconds: 30,
      project,
      taskId,
    });
    expect(claim.outcome).toBe("claimed");

    const observer = new TaskExecutionObserver(createEmitter(client));
    await observer.recordDispatched({
      attempt: 1,
      executorId: "exec-audit",
      leaseId: claim.lease!.leaseId,
      project: claim.lease!.project,
      taskBriefEventId: briefEventId,
      taskId,
      workerAgentId,
    });

    const dispatchedEvent = findEventByWorkId(
      await listProjectEvents(project, "coordination_dispatched"),
      taskId,
    );

    // The brief_event_id lands under the metadata escape hatch
    // (_memory-context.json additionalProperties: true), not at root
    // context — mirrors the Step 1 fix for task_block events.
    expect(dispatchedEvent?.context?.task_brief_event_id).toBeUndefined();
    const metadata = dispatchedEvent?.context?.metadata as
      | { readonly coordinator_dispatch?: Record<string, unknown> }
      | undefined;
    expect(metadata?.coordinator_dispatch).toEqual(
      expect.objectContaining({
        task_brief_event_id: briefEventId,
      }),
    );
  });

  test("dispatch omits metadata.coordinator_dispatch when no brief is available (ADR 0022 Phase B fallback)", async () => {
    const project = projectName(`no-brief-${randomUUID().slice(0, 6)}`);
    const taskId = `audit-no-brief-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "No-brief audit task", project);

    const client = createRuntimeClient();
    const claim = await new TaskClaimer(client).claimTask({
      leaseSeconds: 30,
      project,
      taskId,
    });
    expect(claim.outcome).toBe("claimed");

    const observer = new TaskExecutionObserver(createEmitter(client));
    await observer.recordDispatched({
      attempt: 1,
      executorId: "exec-audit",
      leaseId: claim.lease!.leaseId,
      project: claim.lease!.project,
      taskId,
      workerAgentId,
    });

    const dispatchedEvent = findEventByWorkId(
      await listProjectEvents(project, "coordination_dispatched"),
      taskId,
    );

    // Pre-Phase-B audit events did not carry metadata.coordinator_dispatch.
    // The new code only attaches it when at least one Coordinator-owned
    // field is present, so absent-brief dispatches stay bit-identical
    // to the prior shape.
    expect(dispatchedEvent?.context?.metadata).toBeUndefined();
  });

  test("failed execution records coordination_failed and coordination_escalated", async () => {
    const project = projectName(`failure-${randomUUID().slice(0, 6)}`);
    const taskId = `audit-failure-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "Failure-path audit task", project);

    const client = createRuntimeClient();
    const claim = await new TaskClaimer(client).claimTask({ leaseSeconds: 30, project, taskId,
    });
    expect(claim.outcome).toBe("claimed");

    const tempDir = await createTempDir();
    const runtimeSecret = `runtime-secret-${randomUUID()}`;
    const script = await createScript(
      tempDir,
      "fail.sh",
      "#!/bin/sh\nprintf 'worker failed with %s' \"$DATACORE_RUNTIME_BEARER_TOKEN\" >&2\nexit 23\n",
    );
    const executor = new CliExecutor(
      createExecutorProfile([script], ["DATACORE_RUNTIME_BEARER_TOKEN"]),
      { DATACORE_RUNTIME_BEARER_TOKEN: runtimeSecret },
    );
    const observer = new TaskExecutionObserver(createEmitter(client));

    await observer.recordDispatched({
      attempt: 1,
      executorId: "exec-audit",
      leaseId: claim.lease!.leaseId,
      project: claim.lease!.project,
      taskId,
      workerAgentId,
    });
    const result = await executor.execute({
      assignedTo: workerAgentId,
      project: claim.lease!.project,
      summary: "Failure-path audit task",
      taskId,
    });

    const outcome = await observer.observeExecutionResult({
      attempt: 1,
      executorId: "exec-audit",
      leaseId: claim.lease!.leaseId,
      project: claim.lease!.project,
      result,
      taskId,
      workerAgentId,
    });

    expect(outcome.outcome).toBe("escalated");
    if (outcome.outcome === "succeeded") {
      throw new Error("Expected failure/escalation outcome for non-zero executor exit.");
    }
    expect(outcome.failureClass).toBe("executor_exit_nonzero");
    expect(outcome.failureDetail).toBe("worker failed with <REDACTED-secret>");

    const failedEvent = findEventByWorkId(
      await listProjectEvents(project, "coordination_failed"),
      taskId,
    );
    const escalatedEvent = findEventByWorkId(
      await listProjectEvents(project, "coordination_escalated"),
      taskId,
    );

    expect(failedEvent?.source).toBe(workerAgentId);
    expect(failedEvent?.context?.failure_class).toBe("executor_exit_nonzero");
    expect(failedEvent?.context?.failure_detail).toBe("worker failed with <REDACTED-secret>");
    expect(failedEvent?.context?.executor_id).toBe("exec-audit");
    expect(failedEvent?.context?.dispatch_rationale_code).toBeUndefined();
    expect(failedEvent?.context?.authenticated_agent_id).toBe(coordinatorAgentId);
    expect(failedEvent?.context?.forwarded_agent_id).toBe(workerAgentId);

    expect(escalatedEvent?.source).toBe(workerAgentId);
    expect(escalatedEvent?.context?.escalation_reason).toBe("executor_exit_nonzero");
    expect(escalatedEvent?.context?.failure_detail).toBe("worker failed with <REDACTED-secret>");
    expect(escalatedEvent?.context?.dispatch_rationale_code).toBeUndefined();
    expect(escalatedEvent?.context?.authenticated_agent_id).toBe(coordinatorAgentId);
    expect(escalatedEvent?.context?.forwarded_agent_id).toBe(workerAgentId);
  });

  test("dispatch error emits failed and escalated audit with a thrown-error class", async () => {
    const project = projectName(`dispatch-error-${randomUUID().slice(0, 6)}`);
    const taskId = `audit-dispatch-error-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "Dispatch-error audit task", project);

    const client = createRuntimeClient();
    const claim = await new TaskClaimer(client).claimTask({ leaseSeconds: 30, project, taskId,
    });
    expect(claim.outcome).toBe("claimed");

    const observer = new TaskExecutionObserver(createEmitter(client));
    const dispatchError = new Error("executor binary missing");

    const outcome = await observer.observeDispatchError({
      attempt: 2,
      error: dispatchError,
      executorId: "exec-audit",
      leaseId: claim.lease!.leaseId,
      project: claim.lease!.project,
      taskId,
      workerAgentId,
    });

    expect(outcome.outcome).toBe("escalated");
    if (outcome.outcome === "succeeded") {
      throw new Error("Expected escalation outcome for dispatch error.");
    }
    expect(outcome.failureClass).toBe("Error");

    const failedEvent = findEventByWorkId(
      await listProjectEvents(project, "coordination_failed"),
      taskId,
    );
    const escalatedEvent = findEventByWorkId(
      await listProjectEvents(project, "coordination_escalated"),
      taskId,
    );

    expect(failedEvent?.context?.attempt).toBe(2);
    expect(failedEvent?.context?.failure_class).toBe("Error");
    expect(escalatedEvent?.context?.escalation_reason).toBe("Error");
  });
});
