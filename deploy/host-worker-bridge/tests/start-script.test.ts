import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startHostWorkerBridgeProcess } from "../src/start";

function uniqueValue(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

function setupWorkspace(options: { readonly withProjectWorkspaces?: boolean } = {}): {
  readonly root: string;
  readonly bridgeRoot: string;
  readonly envFile: string;
  readonly pidFile: string;
  readonly stateDir: string;
} {
  const root = mkdtempSync(join(tmpdir(), "datacore-host-worker-bridge-start-"));
  const bridgeRoot = join(root, "deploy", "host-worker-bridge");
  const stateDir = join(root, "bridge-state");
  const envFile = join(root, ".env");
  const pidFile = join(stateDir, "host-worker-bridge.pid");
  const withProjectWorkspaces = options.withProjectWorkspaces ?? true;

  mkdirSync(join(bridgeRoot, "src"), { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(envFile, [
    `DATACORE_WORKER_BRIDGE_TOKEN=${uniqueValue("bridge-token")}`,
    `DATACORE_WORKER_BRIDGE_STATE_DIR=${stateDir}`,
    ...(withProjectWorkspaces ? [`DATACORE_WORKER_PROJECT_WORKSPACES=${JSON.stringify({ "datacore-platform": root })}`] : []),
    "",
  ].join("\n"), "utf8");

  return { root, bridgeRoot, envFile, pidFile, stateDir };
}

describe("host-worker-bridge TypeScript starter", () => {
  test("cleans up the detached bridge process on readiness timeout", async () => {
    const { root, bridgeRoot, envFile, pidFile } = setupWorkspace();
    const signals: Array<NodeJS.Signals | number | undefined> = [];
    try {
      await expect(startHostWorkerBridgeProcess({ bridgeRoot, workspaceRoot: root }, {
        env: { DATACORE_PLATFORM_ENV_FILE: envFile },
        runner: () => ({ status: 0, stdout: "" }),
        spawnBridge: (_entrypoint, _logFile, _cwd, _env) => {
          writeFileSync(pidFile, "4242\n", "utf8");
          return 4242;
        },
        isProcessAlive: (pid) => pid === 4242,
        killProcess: (_pid, signal) => {
          signals.push(signal);
        },
        probeHttp: async () => false,
        sleep: async () => {},
      })).rejects.toThrow("Host worker bridge did not become reachable; cleaned up pid=4242.");

      expect(signals).toContain("SIGTERM");
      expect(signals).toContain("SIGKILL");
      expect(existsSync(pidFile)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("reuses an existing healthy bridge", async () => {
    const { root, bridgeRoot, envFile, pidFile } = setupWorkspace();
    writeFileSync(pidFile, "1234\n", "utf8");

    try {
      const message = await startHostWorkerBridgeProcess({ bridgeRoot, workspaceRoot: root }, {
        env: { DATACORE_PLATFORM_ENV_FILE: envFile },
        runner: () => ({ status: 0, stdout: "" }),
        isProcessAlive: (pid) => pid === 1234,
        probeHttp: async () => true,
        spawnBridge: () => {
          throw new Error("should not spawn");
        },
      });

      expect(message).toBe("Host worker bridge already running on port 43196.");
      expect(readFileSync(pidFile, "utf8")).toBe("1234\n");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("requires explicit project workspace mappings", async () => {
    const { root, bridgeRoot, envFile } = setupWorkspace({ withProjectWorkspaces: false });
    try {
      await expect(startHostWorkerBridgeProcess({ bridgeRoot, workspaceRoot: root }, {
        env: { DATACORE_PLATFORM_ENV_FILE: envFile },
        runner: () => ({ status: 0, stdout: "" }),
        spawnBridge: () => {
          throw new Error("should not spawn");
        },
      })).rejects.toThrow(`DATACORE_WORKER_PROJECT_WORKSPACES must be set in ${envFile}`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("preserves explicit project workspace mappings", async () => {
    const { root, bridgeRoot, envFile, pidFile } = setupWorkspace();
    const explicitWorkspaces = JSON.stringify({ "Project-A": "/custom/project-a", "Project-B": "/custom/project-b" });
    writeFileSync(envFile, [
      `DATACORE_WORKER_BRIDGE_TOKEN=${uniqueValue("bridge-token")}`,
      `DATACORE_WORKER_BRIDGE_STATE_DIR=${join(root, "bridge-state")}`,
      `DATACORE_WORKER_PROJECT_WORKSPACES=${explicitWorkspaces}`,
      "",
    ].join("\n"), "utf8");

    try {
      let spawnedEnv: NodeJS.ProcessEnv | undefined;
      const message = await startHostWorkerBridgeProcess({ bridgeRoot, workspaceRoot: root }, {
        env: { DATACORE_PLATFORM_ENV_FILE: envFile },
        runner: () => ({ status: 0, stdout: "" }),
        spawnBridge: (_entrypoint, _logFile, _cwd, env) => {
          spawnedEnv = env;
          writeFileSync(pidFile, "6789\n", "utf8");
          return 6789;
        },
        probeHttp: async () => true,
      });

      expect(message).toBe("Host worker bridge is ready on port 43196.");
      expect(spawnedEnv?.DATACORE_WORKER_PROJECT_WORKSPACES).toBe(explicitWorkspaces);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("strips shell quoting from project workspace mappings before parsing", async () => {
    // Regression: 0.1.64 install (2026-06-12). The bundle .env
    // single-quotes JSON values so a shell source preserves them;
    // launchd starts consume the quotes via the shell, but the
    // installer-driven start path reads the RAW file value through
    // parseEnvFile and crashed in JSON.parse ("Single quotes (') are
    // not allowed in JSON"). The spawned bridge must receive the
    // logical (unquoted) JSON.
    const { root, bridgeRoot, envFile, pidFile } = setupWorkspace();
    const logicalWorkspaces = JSON.stringify({ "Project-A": "/custom/project-a" });
    writeFileSync(envFile, [
      `DATACORE_WORKER_BRIDGE_TOKEN=${uniqueValue("bridge-token")}`,
      `DATACORE_WORKER_BRIDGE_STATE_DIR=${join(root, "bridge-state")}`,
      `DATACORE_WORKER_PROJECT_WORKSPACES='${logicalWorkspaces}'`,
      "",
    ].join("\n"), "utf8");

    try {
      let spawnedEnv: NodeJS.ProcessEnv | undefined;
      const message = await startHostWorkerBridgeProcess({ bridgeRoot, workspaceRoot: root }, {
        env: { DATACORE_PLATFORM_ENV_FILE: envFile },
        runner: () => ({ status: 0, stdout: "" }),
        spawnBridge: (_entrypoint, _logFile, _cwd, env) => {
          spawnedEnv = env;
          writeFileSync(pidFile, "6790\n", "utf8");
          return 6790;
        },
        probeHttp: async () => true,
      });

      expect(message).toBe("Host worker bridge is ready on port 43196.");
      expect(spawnedEnv?.DATACORE_WORKER_PROJECT_WORKSPACES).toBe(logicalWorkspaces);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("defaults worker liveness files from DATACORE_HOME runtime state", async () => {
    const { root, bridgeRoot, envFile, pidFile } = setupWorkspace();
    const datacoreHome = join(root, "datacore-home");
    writeFileSync(envFile, [
      `DATACORE_HOME=${datacoreHome}`,
      `DATACORE_WORKER_BRIDGE_TOKEN=${uniqueValue("bridge-token")}`,
      `DATACORE_WORKER_BRIDGE_STATE_DIR=${join(root, "bridge-state")}`,
      `DATACORE_WORKER_PROJECT_WORKSPACES=${JSON.stringify({ "datacore-platform": root })}`,
      "",
    ].join("\n"), "utf8");

    try {
      let spawnedEnv: NodeJS.ProcessEnv | undefined;
      const message = await startHostWorkerBridgeProcess({ bridgeRoot, workspaceRoot: root }, {
        env: { DATACORE_PLATFORM_ENV_FILE: envFile },
        runner: () => ({ status: 0, stdout: "" }),
        spawnBridge: (_entrypoint, _logFile, _cwd, env) => {
          spawnedEnv = env;
          writeFileSync(pidFile, "7890\n", "utf8");
          return 7890;
        },
        probeHttp: async () => true,
      });

      expect(message).toBe("Host worker bridge is ready on port 43196.");
      expect(spawnedEnv?.DATACORE_WORKER_PRESENCE_PATH).toBe(join(datacoreHome, "runtime", "worker-presence.json"));
      expect(spawnedEnv?.DATACORE_WORKER_REGISTRY_PATH).toBe(join(datacoreHome, "runtime", "worker-registry.json"));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("requires the bridge token before spawning", async () => {
    const { root, bridgeRoot, envFile } = setupWorkspace();
    writeFileSync(envFile, "DATACORE_WORKER_BRIDGE_STATE_DIR=/tmp/bridge-state\n", "utf8");

    try {
      await expect(startHostWorkerBridgeProcess({ bridgeRoot, workspaceRoot: root }, {
        env: { DATACORE_PLATFORM_ENV_FILE: envFile },
        runner: () => ({ status: 0, stdout: "" }),
        spawnBridge: () => {
          throw new Error("should not spawn");
        },
      })).rejects.toThrow(`DATACORE_WORKER_BRIDGE_TOKEN must be set in ${envFile}`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("refuses pull dispatch when the Runtime token belongs to another agent", async () => {
    const { root, bridgeRoot, envFile } = setupWorkspace();
    writeFileSync(envFile, [
      `DATACORE_WORKER_BRIDGE_TOKEN=${uniqueValue("bridge-token")}`,
      "DATACORE_WORKER_BRIDGE_POLL_ENABLED=true",
      "DATACORE_WORKER_BRIDGE_POLL_PROJECT=datacore-platform",
      "DATACORE_RUNTIME_URL=http://127.0.0.1:53123",
      "DATACORE_RUNTIME_BEARER_TOKEN=dc_wrong",
      "DATACORE_WORKER_BRIDGE_AGENT_ID=host-worker-bridge",
      `DATACORE_WORKER_PROJECT_WORKSPACES=${JSON.stringify({ "datacore-platform": root })}`,
      "",
    ].join("\n"), "utf8");

    try {
      await expect(startHostWorkerBridgeProcess({ bridgeRoot, workspaceRoot: root }, {
        env: { DATACORE_PLATFORM_ENV_FILE: envFile },
        runner: () => ({ status: 0, stdout: "" }),
        resolveRuntimeIdentity: async () => "coordinator-main",
        spawnBridge: () => {
          throw new Error("must not spawn");
        },
      })).rejects.toThrow("Bridge Runtime token resolves to coordinator-main");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("starts pull dispatch after Runtime verifies the bridge identity", async () => {
    const { root, bridgeRoot, envFile, pidFile } = setupWorkspace();
    writeFileSync(
      envFile,
      readFileSync(envFile, "utf8")
        + "DATACORE_WORKER_BRIDGE_POLL_ENABLED=true\n"
        + "DATACORE_RUNTIME_URL=http://127.0.0.1:53123\n"
        + "DATACORE_RUNTIME_BEARER_TOKEN=dc_bridge\n"
        + "DATACORE_WORKER_BRIDGE_AGENT_ID=host-worker-bridge\n"
        + "DATACORE_WORKER_BRIDGE_POLL_PROJECT=datacore-platform\n",
      "utf8",
    );
    let resolveCalls = 0;

    try {
      const message = await startHostWorkerBridgeProcess({ bridgeRoot, workspaceRoot: root }, {
        env: { DATACORE_PLATFORM_ENV_FILE: envFile },
        runner: () => ({ status: 0, stdout: "" }),
        resolveRuntimeIdentity: async () => {
          resolveCalls += 1;
          return "host-worker-bridge";
        },
        spawnBridge: () => {
          writeFileSync(pidFile, "9911\n", "utf8");
          return 9911;
        },
        probeHttp: async () => true,
      });

      expect(message).toBe("Host worker bridge is ready on port 43196.");
      expect(resolveCalls).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("starts pull dispatch without a poll project, as a stock Local Edition install does", async () => {
    // Regression, 2026-09-23: requiring DATACORE_WORKER_BRIDGE_POLL_PROJECT made
    // every Local Edition install fail at bridge start. The installer enables
    // pull dispatch and ships the project empty, which means "poll every
    // project" -- the single proxy bridge serves all of them.
    const { root, bridgeRoot, envFile, pidFile } = setupWorkspace();
    writeFileSync(
      envFile,
      readFileSync(envFile, "utf8")
        + "DATACORE_WORKER_BRIDGE_POLL_ENABLED=true\n"
        + "DATACORE_RUNTIME_URL=http://127.0.0.1:53123\n"
        + "DATACORE_RUNTIME_BEARER_TOKEN=dc_bridge\n"
        + "DATACORE_WORKER_BRIDGE_AGENT_ID=host-worker-bridge\n"
        + "DATACORE_WORKER_BRIDGE_POLL_PROJECT=\n",
      "utf8",
    );

    try {
      const message = await startHostWorkerBridgeProcess({ bridgeRoot, workspaceRoot: root }, {
        env: { DATACORE_PLATFORM_ENV_FILE: envFile },
        runner: () => ({ status: 0, stdout: "" }),
        resolveRuntimeIdentity: async () => "host-worker-bridge",
        spawnBridge: () => {
          writeFileSync(pidFile, "9912\n", "utf8");
          return 9912;
        },
        probeHttp: async () => true,
      });

      expect(message).toBe("Host worker bridge is ready on port 43196.");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
