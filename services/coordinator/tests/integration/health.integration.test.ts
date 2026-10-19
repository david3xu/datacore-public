import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { startCoordinatorApp, type RunningCoordinatorApp } from "../../src/app/runtime.ts";
import { loadConfig } from "../../src/config/index.ts";
import {
  startMockRuntimeServer,
  type MockRuntimeServer,
} from "@datacore/platform-test-support/mock-runtime";

const apiKey = "coordinator-health-test-api-key";
const defaultProject = `coordinator-health-${randomUUID().slice(0, 8)}`;
let runtimePort = 0;

let runtime: MockRuntimeServer | undefined;
let coordinatorToken = "";
const tempDirs = new Set<string>();
const apps: RunningCoordinatorApp[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "datacore-coordinator-health-"));
  tempDirs.add(dir);
  return dir;
}

async function createExecutorConfig(directory: string): Promise<string> {
  const path = join(directory, "executors.json");
  await writeFile(
    path,
    JSON.stringify([
      {
        command: ["/bin/sh", "-c", "printf ready"],
        env_allowlist: [],
        executor_id: "health-exec",
        max_parallelism: 1,
        mcp_tool_bundles: ["implementation_worker"],
        mode: "cli",
        target_agent: "worker-main",
        timeout_seconds: 5,
      },
    ]),
  );
  return path;
}

async function fetchJson(
  port: number,
  path: "/health" | "/ready",
): Promise<{ readonly body: Record<string, unknown>; readonly status: number }> {
  let lastError: unknown;

  await Bun.sleep(75);

  for (let attempt = 0; attempt < 25; attempt += 1) {
    try {
      const response = await globalThis.fetch(`http://127.0.0.1:${port}${path}`);
      return {
        body: (await response.json()) as Record<string, unknown>,
        status: response.status,
      };
    } catch (error) {
      lastError = error;
      await Bun.sleep(Math.min(250, 20 * (attempt + 1)));
    }
  }

  throw lastError;
}

// Builds the Coordinator config through the real loadConfig, then binds its
// HTTP server to port 0 so the OS picks a free port; app.httpPort reports the
// port actually bound (src/app/runtime.ts). loadConfig rightly refuses
// DATACORE_HTTP_PORT=0 for a deployment, so the value passed to it is only a
// placeholder that is never bound. Reserving a port with listen(0) and
// releasing it first races other sockets.
function coordinatorConfigOnFreePort(env: Record<string, string>): ReturnType<typeof loadConfig> {
  return { ...loadConfig({ ...env, DATACORE_HTTP_PORT: "1" }), httpPort: 0 };
}

// Nothing can listen on port 0, so this Runtime URL is unreachable on every
// host. A fixed high port such as 59999 sits in the ephemeral range and can be
// held by another socket.
const UNREACHABLE_RUNTIME_URL = "http://127.0.0.1:0";

describe("Coordinator health/readiness integration", () => {
  beforeAll(async () => {
    // Port 0: the OS picks a free port and the mock reports it through
    // baseUrl. The Coordinator binds port 0 too (coordinatorConfigOnFreePort).
    runtime = startMockRuntimeServer({
      defaultProject,
      httpApiKey: apiKey,
      httpPort: 0,
      taskEvidenceGateProjects: [],
    });
    runtimePort = Number(new URL(runtime.baseUrl).port);

    coordinatorToken = (
      await runtime.createAgent({
        agentId: `coordinator-health-${randomUUID().slice(0, 8)}`,
        scopes: ["tasks:read", "events:read"],
      })
    ).token;
  });

  afterEach(async () => {
    while (apps.length > 0) {
      await apps.pop()?.shutdown();
    }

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

  test("/health is lightweight and /ready is 200 only when Runtime and executors are both available", async () => {
    const tempDir = await createTempDir();
    const executorConfigPath = await createExecutorConfig(tempDir);
    const app = startCoordinatorApp(
      coordinatorConfigOnFreePort({
        DATACORE_COORDINATOR_AGENT_ID: "coordinator-health",
        DATACORE_EXECUTOR_CONFIG_PATH: executorConfigPath,
        DATACORE_RUNTIME_BEARER_TOKEN: coordinatorToken,
        DATACORE_COORDINATOR_PROJECT_SCOPE: defaultProject,
        DATACORE_RUNTIME_URL: `http://127.0.0.1:${runtimePort}`,
      }),
    );
    apps.push(app);

    const health = await fetchJson(app.httpPort, "/health");
    const ready = await fetchJson(app.httpPort, "/ready");

    expect(health.status).toBe(200);
    expect(health.body.status).toBe("ok");
    expect(ready.status).toBe(200);
    expect(ready.body.status).toBe("ready");
  });

  test("/ready returns 503 with runtime detail when Runtime is unreachable", async () => {
    const tempDir = await createTempDir();
    const executorConfigPath = await createExecutorConfig(tempDir);
    const app = startCoordinatorApp(
      coordinatorConfigOnFreePort({
        DATACORE_COORDINATOR_AGENT_ID: "coordinator-health",
        DATACORE_EXECUTOR_CONFIG_PATH: executorConfigPath,
        DATACORE_RUNTIME_BEARER_TOKEN: coordinatorToken,
        DATACORE_COORDINATOR_PROJECT_SCOPE: defaultProject,
        DATACORE_RUNTIME_URL: UNREACHABLE_RUNTIME_URL,
      }),
    );
    apps.push(app);

    const ready = await fetchJson(app.httpPort, "/ready");
    const checks = ready.body.checks as Record<string, Record<string, unknown>>;

    expect(ready.status).toBe(503);
    expect(ready.body.status).toBe("not_ready");
    expect(checks.runtime?.ok).toBe(false);
    expect(typeof checks.runtime?.detail).toBe("string");
    expect(checks.executors?.ok).toBe(true);
  });

  test("/ready returns 503 when the executor registry is not loadable", async () => {
    const tempDir = await createTempDir();
    const badConfigPath = join(tempDir, "bad-executors.json");
    await writeFile(badConfigPath, "{not-json");

    const app = startCoordinatorApp(
      coordinatorConfigOnFreePort({
        DATACORE_COORDINATOR_AGENT_ID: "coordinator-health",
        DATACORE_EXECUTOR_CONFIG_PATH: badConfigPath,
        DATACORE_RUNTIME_BEARER_TOKEN: coordinatorToken,
        DATACORE_COORDINATOR_PROJECT_SCOPE: defaultProject,
        DATACORE_RUNTIME_URL: `http://127.0.0.1:${runtimePort}`,
      }),
    );
    apps.push(app);

    const ready = await fetchJson(app.httpPort, "/ready");
    const checks = ready.body.checks as Record<string, Record<string, unknown>>;

    expect(ready.status).toBe(503);
    expect(ready.body.status).toBe("not_ready");
    expect(checks.executors?.ok).toBe(false);
    expect(typeof checks.executors?.detail).toBe("string");
  });
});
