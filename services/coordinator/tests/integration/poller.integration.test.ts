import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { loadConfig } from "../../src/config/index.ts";
import { TaskPoller } from "../../src/poller/service.ts";
import { RuntimeClient } from "../../src/runtime/client.ts";
import {
  startMockRuntimeServer,
  type MockRuntimeServer,
} from "@datacore/platform-test-support/mock-runtime";

const apiKey = "coordinator-test-api-key";
const defaultProject = `coordinator-default-${randomUUID().slice(0, 8)}`;
let serverPort = 0;

let runtime: MockRuntimeServer | undefined;
let runtimeAgentToken = "";
const tempDirs = new Set<string>();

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

describe("Coordinator poller integration", () => {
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

    runtimeAgentToken = (
      await runtime.createAgent({
        agentId: `coordinator-${randomUUID().slice(0, 8)}`,
        scopes: ["tasks:read"],
      })
    ).token;

    const createdTask = `task-created-${randomUUID().slice(0, 8)}`;
    const assignedTask = `task-assigned-${randomUUID().slice(0, 8)}`;
    const reworkTask = `task-rework-${randomUUID().slice(0, 8)}`;
    const blockedTask = `task-blocked-${randomUUID().slice(0, 8)}`;

    expect(
      (
        await request("/api/v1/tasks", apiKey, {
          body: JSON.stringify({
            source: "bootstrap",
            summary: "Created task candidate",
            task_id: createdTask,
          }),
          method: "POST",
        })
      ).status,
    ).toBe(201);

    expect(
      (
        await request("/api/v1/tasks", apiKey, {
          body: JSON.stringify({
            source: "bootstrap",
            status: "assigned",
            summary: "Assigned task candidate",
            task_id: assignedTask,
          }),
          method: "POST",
        })
      ).status,
    ).toBe(201);

    expect(
      (
        await request("/api/v1/tasks", apiKey, {
          body: JSON.stringify({
            source: "bootstrap",
            summary: "Rework task seed",
            task_id: reworkTask,
          }),
          method: "POST",
        })
      ).status,
    ).toBe(201);

    expect(
      (
        await request(`/api/v1/tasks/${reworkTask}`, apiKey, {
          body: JSON.stringify({
            content: "Needs another pass",
            source: "bootstrap",
            status: "rework",
          }),
          method: "PATCH",
        })
      ).status,
    ).toBe(200);

    expect(
      (
        await request("/api/v1/tasks", apiKey, {
          body: JSON.stringify({
            source: "bootstrap",
            summary: "Blocked task non-candidate",
            task_id: blockedTask,
          }),
          method: "POST",
        })
      ).status,
    ).toBe(201);

    expect(
      (
        await request(`/api/v1/tasks/${blockedTask}`, apiKey, {
          body: JSON.stringify({
            content: "Waiting on manual input",
            source: "bootstrap",
            status: "blocked",
          }),
          method: "PATCH",
        })
      ).status,
    ).toBe(200);
  });

  afterAll(async () => {
    await runtime?.shutdown();
    await Promise.all(
      [...tempDirs].map(async (dir) => {
        tempDirs.delete(dir);
        await rm(dir, { force: true, recursive: true });
      }),
    );
  });

  test("loadConfig requires explicit runtime URL and bearer token", () => {
    expect(() =>
      loadConfig({
        DATACORE_HTTP_PORT: "44110",
        DATACORE_RUNTIME_BEARER_TOKEN: runtimeAgentToken,
      }),
    ).toThrow("DATACORE_RUNTIME_URL is required.");

    expect(() =>
      loadConfig({
        DATACORE_HTTP_PORT: "44110",
        DATACORE_RUNTIME_URL: `http://127.0.0.1:${serverPort}`,
      }),
    ).toThrow("DATACORE_RUNTIME_BEARER_TOKEN is required.");

    expect(() =>
      loadConfig({
        DATACORE_HTTP_PORT: "44110",
        DATACORE_RUNTIME_BEARER_TOKEN: runtimeAgentToken,
        DATACORE_RUNTIME_URL: `http://127.0.0.1:${serverPort}`,
      }),
    ).toThrow("DATACORE_COORDINATOR_PROJECT_SCOPE is required.");
  });

  test("loadConfig fails loud for malformed Runtime discovery values without echoing secrets", async () => {
    expect(() =>
      loadConfig({
        DATACORE_HTTP_PORT: "44110",
        DATACORE_RUNTIME_BEARER_TOKEN: "super-secret-token",
        DATACORE_RUNTIME_URL: "not-a-url",
      }),
    ).toThrow("DATACORE_RUNTIME_URL must be a valid absolute URL.");

    const tempDir = await mkdtemp(join(tmpdir(), "datacore-coordinator-config-"));
    tempDirs.add(tempDir);
    const caPath = join(tempDir, "runtime-ca.pem");
    await writeFile(caPath, "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n");

    expect(() =>
      loadConfig({
        DATACORE_HTTP_PORT: "44110",
        DATACORE_RUNTIME_BEARER_TOKEN: "super-secret-token",
        DATACORE_COORDINATOR_PROJECT_SCOPE: defaultProject,
        DATACORE_RUNTIME_CA_CERT_PATH: caPath,
        DATACORE_RUNTIME_URL: `http://127.0.0.1:${serverPort}`,
      }),
    ).toThrow("DATACORE_RUNTIME_CA_CERT_PATH requires DATACORE_RUNTIME_URL to use https.");

    expect(() =>
      loadConfig({
        DATACORE_HTTP_PORT: "44110",
        DATACORE_RUNTIME_BEARER_TOKEN: "super-secret-token",
        DATACORE_COORDINATOR_PROJECT_SCOPE: defaultProject,
        DATACORE_RUNTIME_CA_CERT_PATH: join(tempDir, "missing.pem"),
        DATACORE_RUNTIME_URL: "https://runtime.internal.example",
      }),
    ).toThrow(
      "DATACORE_RUNTIME_CA_CERT_PATH must point to a readable non-empty CA certificate file.",
    );
  });

  test("loadConfig accepts explicit https discovery with a readable CA file", async () => {
    const tempDir = await mkdtemp(join(tmpdir(), "datacore-coordinator-config-"));
    tempDirs.add(tempDir);
    const caPath = join(tempDir, "runtime-ca.pem");
    await writeFile(caPath, "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n");

    const config = loadConfig({
      DATACORE_HTTP_PORT: "44110",
      DATACORE_RUNTIME_BEARER_TOKEN: runtimeAgentToken,
      DATACORE_COORDINATOR_PROJECT_SCOPE: defaultProject,
      DATACORE_RUNTIME_CA_CERT_PATH: caPath,
      DATACORE_RUNTIME_URL: "https://runtime.internal.example",
    });

    expect(config.runtimeUrl).toBe("https://runtime.internal.example");
    expect(config.runtimeCaCertPath).toContain("runtime-ca.pem");
  });

  test("poller returns runnable task candidates from the published Runtime contract", async () => {
    const config = loadConfig({
      DATACORE_HTTP_PORT: "44110",
      DATACORE_RUNTIME_BEARER_TOKEN: runtimeAgentToken,
      DATACORE_COORDINATOR_PROJECT_SCOPE: defaultProject,
      DATACORE_RUNTIME_URL: `http://127.0.0.1:${serverPort}`,
      DATACORE_TASK_SCAN_LIMIT: "100",
    });

    const client = new RuntimeClient({
      bearerToken: config.runtimeBearerToken,
      caCertPath: config.runtimeCaCertPath,
      projectScope: config.runtimeProjectScope,
      taskScanLimit: config.taskScanLimit,
      url: config.runtimeUrl,
    });

    const tasks = await client.listRunnableTasks();
    expect(tasks.length).toBeGreaterThanOrEqual(3);
    expect(tasks.some((task) => task.status === "created")).toBe(true);
    expect(tasks.some((task) => task.status === "assigned")).toBe(true);
    expect(tasks.some((task) => task.status === "rework")).toBe(true);
    expect(tasks.some((task) => task.status === "blocked")).toBe(false);
  });

  test("poller honors cadence and exposes bounded backoff when Runtime fails", async () => {
    const ticks: string[] = [];
    const client = new RuntimeClient({
      bearerToken: runtimeAgentToken,
      caCertPath: undefined,
      taskScanLimit: 100,
      url: `http://127.0.0.1:${serverPort}`,
    });

    const poller = new TaskPoller(client, {
      intervalMs: 50,
      maxBackoffMs: 120,
      onTick: (tick) => {
        ticks.push(tick.at);
      },
    });

    poller.start();
    await Bun.sleep(140);
    expect(ticks.length).toBeGreaterThanOrEqual(2);

    const firstGapMs = new Date(ticks[1]!).getTime() - new Date(ticks[0]!).getTime();
    expect(firstGapMs).toBeGreaterThanOrEqual(40);

    await runtime?.shutdown();
    runtime = undefined;

    await Bun.sleep(160);
    const snapshot = poller.snapshot();
    poller.stop();

    expect(snapshot.consecutiveFailures).toBeGreaterThanOrEqual(1);
    expect(typeof snapshot.lastError).toBe("string");
    expect(snapshot.nextDelayMs).toBeGreaterThanOrEqual(100);
    expect(snapshot.nextDelayMs).toBeLessThanOrEqual(120);
  });

  test("stop waits for an active poll cycle to finish", async () => {
    let releasePoll!: () => void;
    let markPollStarted!: () => void;
    const pollStarted = new Promise<void>((resolve) => {
      markPollStarted = resolve;
    });
    const pollCanFinish = new Promise<void>((resolve) => {
      releasePoll = resolve;
    });
    let completed = false;
    const poller = new TaskPoller({
      async listRunnableTasks() {
        markPollStarted();
        await pollCanFinish;
        completed = true;
        return [];
      },
    } as any, {
      intervalMs: 50,
      maxBackoffMs: 120,
    });

    poller.start();
    await pollStarted;
    const stopped = poller.stop();
    await Bun.sleep(20);
    expect(completed).toBe(false);
    releasePoll();
    await stopped;
    expect(completed).toBe(true);
  });
});
