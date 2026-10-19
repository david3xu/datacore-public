import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";

import { RUNTIME_TASKS_PATH } from "@datacore/runtime-contracts/runtime-http-paths";
import { LeaseExpiredError, TaskClaimer } from "../../src/claimer/service.ts";
import { RuntimeClient } from "../../src/runtime/client.ts";
import {
  startMockRuntimeServer,
  type MockRuntimeServer,
} from "@datacore/platform-test-support/mock-runtime";

const apiKey = "coordinator-claimer-test-api-key";
const defaultProject = `coordinator-claimer-${randomUUID().slice(0, 8)}`;
// Bind an ephemeral port and read back what the OS assigned. Guessing a random
// port inside a fixed band collided with real local Runtime instances listening in
// the same range: requests went to a real Runtime, which rejected the mock's token,
// and the suite failed with 401s that read as an auth regression rather than a port
// clash. `runtimeBaseUrl` is assigned once the mock server has bound.
let runtimeBaseUrl = "";

let runtime: MockRuntimeServer | undefined;
let claimerOneToken = "";
let claimerTwoToken = "";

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

async function seedTask(taskId: string, summary: string): Promise<void> {
  const response = await request(RUNTIME_TASKS_PATH, apiKey, {
    body: JSON.stringify({
      source: "bootstrap",
      summary,
      task_id: taskId,
    }),
    method: "POST",
  });
  expect(response.status).toBe(201);
}

function createClaimer(token: string): TaskClaimer {
  return new TaskClaimer(
    new RuntimeClient({
      bearerToken: token,
      taskScanLimit: 100,
      url: runtimeBaseUrl,
    }),
  );
}

describe("Coordinator claimer integration", () => {
  beforeAll(async () => {
    runtime = startMockRuntimeServer({
      defaultProject,
      httpApiKey: apiKey,
      httpPort: 0,
      taskEvidenceGateProjects: [],
    });
    runtimeBaseUrl = runtime.baseUrl;

    claimerOneToken = (
      await runtime.createAgent({
        agentId: `claimer-one-${randomUUID().slice(0, 8)}`,
        scopes: ["tasks:write"],
      })
    ).token;
    claimerTwoToken = (
      await runtime.createAgent({
        agentId: `claimer-two-${randomUUID().slice(0, 8)}`,
        scopes: ["tasks:write"],
      })
    ).token;
  });

  afterAll(async () => {
    await runtime?.shutdown();
  });

  test("concurrent claim attempts produce exactly one winner", async () => {
    const taskId = `claim-race-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "Claim-race task");

    const claimerOne = createClaimer(claimerOneToken);
    const claimerTwo = createClaimer(claimerTwoToken);

    const [first, second] = await Promise.all([
      claimerOne.claimTask({ leaseSeconds: 30, project: defaultProject, taskId }),
      claimerTwo.claimTask({ leaseSeconds: 30, project: defaultProject, taskId }),
    ]);

    const claimed = [first, second].filter((result) => result.outcome === "claimed");
    const busy = [first, second].filter((result) => result.outcome === "busy");

    expect(claimed).toHaveLength(1);
    expect(busy).toHaveLength(1);
    expect(claimed[0]?.lease?.taskId).toBe(taskId);
    expect(claimed[0]?.lease?.workKind).toBe("task");
  });

  test("expired lease can be reacquired by the same coordinator path", async () => {
    const taskId = `claim-expire-reacquire-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "Reacquire-after-expiry task");

    const claimer = createClaimer(claimerOneToken);
    const initial = await claimer.claimTask({ leaseSeconds: 1, project: defaultProject, taskId });

    expect(initial.outcome).toBe("claimed");
    const initialLease = initial.lease!;

    await Bun.sleep(1200);

    const reacquiredLease = await claimer.ensureActiveClaim(initialLease, {
      leaseSeconds: 30,
    });

    expect(reacquiredLease.taskId).toBe(taskId);
    expect(reacquiredLease.leaseId).not.toBe(initialLease.leaseId);
    expect(new Date(reacquiredLease.expiresAt).getTime()).toBeGreaterThan(
      new Date(initialLease.expiresAt).getTime(),
    );
  });

  test("expired lease surfaces a clear error when another coordinator wins the re-claim", async () => {
    const taskId = `claim-expire-lose-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "Expired-lease loser task");

    const claimerOne = createClaimer(claimerOneToken);
    const claimerTwo = createClaimer(claimerTwoToken);

    const firstAttempt = await claimerOne.claimTask({ leaseSeconds: 1, project: defaultProject, taskId });
    expect(firstAttempt.outcome).toBe("claimed");
    const originalLease = firstAttempt.lease!;

    await Bun.sleep(1200);

    const secondAttempt = await claimerTwo.claimTask({ leaseSeconds: 30, project: defaultProject, taskId });
    expect(secondAttempt.outcome).toBe("claimed");

    await expect(
      claimerOne.ensureActiveClaim(originalLease, {
        leaseSeconds: 30,
      }),
    ).rejects.toBeInstanceOf(LeaseExpiredError);
  });

  test("release is best-effort when the lease is already inactive", async () => {
    const taskId = `claim-release-inactive-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "Inactive release task");

    const claimer = createClaimer(claimerOneToken);
    const claimed = await claimer.claimTask({ leaseSeconds: 1, project: defaultProject, taskId });
    expect(claimed.outcome).toBe("claimed");

    await Bun.sleep(1200);

    const released = await claimer.releaseClaim(claimed.lease!);
    expect(released.outcome).toBe("inactive");
  });

  test("mock runtime serves task-team-state with lifecycle readiness", async () => {
    const taskId = `claim-team-state-${randomUUID().slice(0, 8)}`;
    await seedTask(taskId, "Team-state contract task");

    const client = new RuntimeClient({
      bearerToken: apiKey,
      taskScanLimit: 100,
      url: runtimeBaseUrl,
    });

    const teamState = await client.getTaskTeamState({
      project: defaultProject,
      taskId,
    });

    expect(teamState.lifecycleReadiness.ready).toBe(false);
    expect(teamState.lifecycleReadiness.blockers).toEqual([
      {
        category: "no_eligible_worker",
        reason: "No registered workers are available in Datacore.",
      },
    ]);
    expect(teamState.lifecycleReadiness.summary).toBe(
      "No registered workers are available in Datacore.",
    );
  });
});
