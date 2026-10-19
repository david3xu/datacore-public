import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createBridgeServer,
} from "../src/bridge";
import type { BridgeConfig } from "../src/config/bridge";
import type { WorkerSession } from "../src/workers/session-lifecycle";

export function createBridgeTestFixtures() {
  const tempDirs: string[] = [];

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "datacore-host-worker-bridge-test-"));
    tempDirs.push(dir);
    return dir;
  }

  function withTempEnv<T>(entries: Readonly<Record<string, string>>, run: () => T): T {
    const previous = new Map<string, string | undefined>();
    for (const [key, value] of Object.entries(entries)) {
      previous.set(key, process.env[key]);
      process.env[key] = value;
    }
    try {
      return run();
    } finally {
      for (const [key, value] of previous.entries()) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }
    }
  }

  function writeExecutable(root: string, name: string): string {
    const path = join(root, name);
    writeFileSync(path, "#!/usr/bin/env bash\nexit 0\n", "utf8");
    chmodSync(path, 0o755);
    return path;
  }

  function makeConfig(overrides: Partial<BridgeConfig> = {}): BridgeConfig {
    const root = makeTempDir();
    mkdirSync(join(root, "support"), { recursive: true });
    writeFileSync(join(root, "support", "datacore-local-mcp-bridge.sh"), "#!/usr/bin/env bash\n");
    return {
      bind: "127.0.0.1",
      bridgeToken: "bridge-token",
      cliWorkerRoot: root,
      logDir: join(root, "runs"),
      pidFile: join(root, "bridge.pid"),
      port: 0,
      presenceHeartbeatIntervalSeconds: 10,
      presencePath: join(root, "worker-presence.json"),
      presenceStaleAfterSeconds: 120,
      presenceUpdater: join(root, "update-worker-presence.ts"),
      projectWorkspaces: {},
      runtimeLookupTimeoutSeconds: 1,
      sessionCloseHelper: join(root, "close-worker-session.ts"),
      stateDir: root,
      workerRegistryPath: join(root, "worker-registry.json"),
      ...overrides,
    };
  }

  function makeSession(
    overrides: Partial<WorkerSession> & Record<string, unknown> = {},
  ): WorkerSession {
    return {
      external_session_id: "thread-1",
      resume_supported: true,
      state: "active",
      task_id: "DCP-AI13-test",
      tool: "codex",
      ...overrides,
    };
  }

  function baseConfig() {
    return {
      bind: "127.0.0.1",
      bridgeToken: "test-token",
      cliWorkerRoot: "/tmp",
      legacyDispatchScript: undefined,
      logDir: "/tmp",
      pidFile: "/tmp/host-worker-bridge.pid",
      port: 0,
      presenceHeartbeatIntervalSeconds: 10,
      presencePath: "/tmp/worker-presence.json",
      presenceStaleAfterSeconds: 120,
      presenceUpdater: "/bin/true",
      projectWorkspaces: { demo: "/tmp" },
      runtimeLookupTimeoutSeconds: 0.1,
      runtimeToken: undefined,
      runtimeUrl: undefined,
      sessionCloseHelper: "/bin/true",
      stateDir: "/tmp",
      workerRegistryPath: "/tmp/worker-registry.json",
    } as const;
  }

  async function dispatch(
    body: unknown,
    authorization: string | null = "Bearer test-token",
  ): Promise<Response> {
    const headers = new Headers({ "Content-Type": "application/json" });
    if (authorization !== null) headers.set("Authorization", authorization);
    const server = createBridgeServer(baseConfig());
    try {
      return await fetch(`${server.url}/dispatch`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      });
    } finally {
      server.stop(true);
    }
  }

  function cleanup(): void {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { force: true, recursive: true });
    }
  }

  return {
    baseConfig,
    cleanup,
    dispatch,
    makeConfig,
    makeSession,
    makeTempDir,
    withTempEnv,
    writeExecutable,
  };
}
