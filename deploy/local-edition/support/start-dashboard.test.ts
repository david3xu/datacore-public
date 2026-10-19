import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DEFAULT_RUNTIME_HTTP_PORT } from "./local-defaults";
import { startDashboard } from "./start-dashboard";
import { startHostWorkerBridge } from "./start-host-worker-bridge";
import { stopHelperProcess } from "./stop-helper-process";
import type { CommandRunner } from "./local-process";

function tempDir(prefix: string): string {
  const dir = join(tmpdir(), `${prefix}-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function createBundle(extraEnv = ""): { bundleDir: string; homeDir: string } {
  const bundleDir = tempDir("datacore-helper-launchers");
  const homeDir = join(bundleDir, "home");
  mkdirSync(join(bundleDir, "generated"), { recursive: true });
  mkdirSync(homeDir, { recursive: true });
  writeFileSync(
    join(bundleDir, ".env"),
    `DATACORE_HOME=${homeDir}\nDATACORE_HTTP_PORT=${DEFAULT_RUNTIME_HTTP_PORT}\nDATACORE_RUNTIME_BEARER_TOKEN=bridge-runtime-token\n${extraEnv}`,
    "utf8",
  );
  writeFileSync(join(bundleDir, "generated/client-tokens.env"), "CLAUDE_DESKTOP_TOKEN=desktop\nCLAUDE_CODE_TOKEN=code\n", "utf8");
  return { bundleDir, homeDir };
}

function okRunner(): CommandRunner {
  return () => ({ status: 0, stdout: "" });
}

describe("Local Edition helper launchers", () => {
  test("startDashboard cleans up the launched process on readiness timeout", async () => {
    const { bundleDir, homeDir } = createBundle();
    const pidFile = join(homeDir, "dashboard/dashboard.pid");
    const killed: Array<NodeJS.Signals | number | undefined> = [];
    let alive = true;

    try {
      await expect(startDashboard(bundleDir, {
        runner: okRunner(),
        spawnDashboard: () => 4242,
        isProcessAlive: () => alive,
        killProcess: (_pid, signal) => {
          killed.push(signal);
          alive = false;
        },
        probeHttp: async () => false,
        sleep: async () => {},
      })).rejects.toThrow("Dashboard did not become reachable within 5s; cleaned up pid=4242.");

      expect(killed).toContain("SIGTERM");
      expect(existsSync(pidFile)).toBe(false);
    } finally {
      rmSync(bundleDir, { force: true, recursive: true });
    }
  });

  test("startDashboard reuses a live recorded pid", async () => {
    const { bundleDir, homeDir } = createBundle();
    const stateDir = join(homeDir, "dashboard");
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(join(stateDir, "dashboard.pid"), "1234\n", "utf8");

    try {
      const message = await startDashboard(bundleDir, {
        runner: okRunner(),
        isProcessAlive: (pid) => pid === 1234,
        spawnDashboard: () => {
          throw new Error("should not spawn");
        },
      });
      expect(message).toBe("Dashboard is already running (pid=1234).");
    } finally {
      rmSync(bundleDir, { force: true, recursive: true });
    }
  });

  test("stopHelperProcess removes stale pid files", async () => {
    const { bundleDir, homeDir } = createBundle();
    const stateDir = join(homeDir, "dashboard");
    const pidFile = join(stateDir, "dashboard.pid");
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(pidFile, "9999\n", "utf8");

    try {
      const message = await stopHelperProcess({
        bundleDir,
        stateEnvKey: "DATACORE_DASHBOARD_STATE_DIR",
        defaultStateSubdir: "dashboard",
        pidFileName: "dashboard.pid",
        notRunningMessage: "Dashboard is not running.",
        stoppedMessage: "Dashboard is stopped.",
        timeoutMessagePrefix: "Dashboard did not stop after TERM",
      }, {
        isProcessAlive: () => false,
      });

      expect(message).toBe("Dashboard is not running.");
      expect(existsSync(pidFile)).toBe(false);
    } finally {
      rmSync(bundleDir, { force: true, recursive: true });
    }
  });

  test("stopHelperProcess sends TERM and removes pid file after stop", async () => {
    const { bundleDir, homeDir } = createBundle();
    const stateDir = join(homeDir, "host-worker-bridge");
    const pidFile = join(stateDir, "host-worker-bridge.pid");
    const signals: Array<NodeJS.Signals | number | undefined> = [];
    let alive = true;
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(pidFile, "2020\n", "utf8");

    try {
      const message = await stopHelperProcess({
        bundleDir,
        stateEnvKey: "DATACORE_WORKER_BRIDGE_STATE_DIR",
        defaultStateSubdir: "host-worker-bridge",
        pidFileName: "host-worker-bridge.pid",
        notRunningMessage: "Host worker bridge is not running.",
        stoppedMessage: "Host worker bridge is stopped.",
        timeoutMessagePrefix: "Host worker bridge did not stop after TERM",
      }, {
        isProcessAlive: () => alive,
        killProcess: (_pid, signal) => {
          signals.push(signal);
          alive = false;
        },
        sleep: async () => {},
      });

      expect(message).toBe("Host worker bridge is stopped.");
      expect(signals).toEqual(["SIGTERM"]);
      expect(existsSync(pidFile)).toBe(false);
    } finally {
      rmSync(bundleDir, { force: true, recursive: true });
    }
  });

  test("startHostWorkerBridge preserves the bridge token instead of substituting the coordinator token", () => {
    const { bundleDir, homeDir } = createBundle();
    writeFileSync(join(bundleDir, "generated/coordinator.env"), "DATACORE_RUNTIME_BEARER_TOKEN=runtime-token\n", "utf8");
    const env: NodeJS.ProcessEnv = {};
    const calls: Array<{ command: string; args: readonly string[] }> = [];
    const runner: CommandRunner = (command, args) => {
      calls.push({ command, args });
      return { status: 0, stdout: "" };
    };

    try {
      startHostWorkerBridge(bundleDir, { env, runner });

      expect(env.DATACORE_PLATFORM_ENV_FILE).toBe(join(bundleDir, ".env"));
      expect(env.DATACORE_WORKER_BRIDGE_STATE_DIR).toBe(join(homeDir, "host-worker-bridge"));
      expect(env.DATACORE_WORKER_PRESENCE_PATH).toBe(join(homeDir, "runtime/worker-presence.json"));
      expect(env.DATACORE_WORKER_REGISTRY_PATH).toBe(join(homeDir, "runtime/worker-registry.json"));
      expect(env.DATACORE_CODEX_AZURE_BIN).toBeUndefined();
      expect(env.DATACORE_COPILOT_AZURE_BIN).toBeUndefined();
      expect(env.DATACORE_RUNTIME_URL).toBe(`http://127.0.0.1:${DEFAULT_RUNTIME_HTTP_PORT}`);
      expect(env.DATACORE_RUNTIME_BEARER_TOKEN).toBe("bridge-runtime-token");
      expect(calls.at(-1)).toEqual({ command: "bun", args: [join(bundleDir, "support/host-worker-bridge/src/start.js")] });
    } finally {
      rmSync(bundleDir, { force: true, recursive: true });
    }
  });

  test("startHostWorkerBridge fails before dispatch when the bridge Runtime credential is missing", () => {
    const { bundleDir, homeDir } = createBundle();
    writeFileSync(
      join(bundleDir, ".env"),
      `DATACORE_HOME=${homeDir}\nDATACORE_HTTP_PORT=${DEFAULT_RUNTIME_HTTP_PORT}\n`,
      "utf8",
    );
    const calls: Array<string> = [];

    try {
      expect(() => startHostWorkerBridge(bundleDir, {
        env: {},
        runner: (command) => {
          calls.push(command);
          return { status: 0, stdout: "" };
        },
      })).toThrow("Missing DATACORE_RUNTIME_BEARER_TOKEN");
      expect(calls).toEqual(["sh", "sh"]);
    } finally {
      rmSync(bundleDir, { force: true, recursive: true });
    }
  });

  test("stopHelperProcess leaves the pid file when TERM does not stop the process", async () => {
    const { bundleDir, homeDir } = createBundle();
    const stateDir = join(homeDir, "dashboard");
    const pidFile = join(stateDir, "dashboard.pid");
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(pidFile, "7777\n", "utf8");

    try {
      await expect(stopHelperProcess({
        bundleDir,
        stateEnvKey: "DATACORE_DASHBOARD_STATE_DIR",
        defaultStateSubdir: "dashboard",
        pidFileName: "dashboard.pid",
        notRunningMessage: "Dashboard is not running.",
        stoppedMessage: "Dashboard is stopped.",
        timeoutMessagePrefix: "Dashboard did not stop after TERM",
      }, {
        isProcessAlive: () => true,
        killProcess: () => {},
        sleep: async () => {},
      })).rejects.toThrow(`Dashboard did not stop after TERM; leaving pid file at ${pidFile}`);

      expect(readFileSync(pidFile, "utf8")).toBe("7777\n");
    } finally {
      rmSync(bundleDir, { force: true, recursive: true });
    }
  });
});
