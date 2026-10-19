import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DEFAULT_COORDINATOR_HTTP_PORT,
  DEFAULT_GATEWAY_HTTP_PORT,
  DEFAULT_PROVIDER_STUB_PORT,
  DEFAULT_RUNTIME_HTTP_PORT,
  DEFAULT_WORKER_BRIDGE_PORT,
} from "./local-defaults";
import { startLocalEdition } from "./start-datacore-local";
import type { CommandRunner } from "./local-process";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { force: true, recursive: true });
});

function tempBundle(): string {
  const dir = mkdtempSync(join(tmpdir(), "datacore-local-start-"));
  tempDirs.push(dir);
  mkdirSync(join(dir, "generated"), { recursive: true });
  writeFileSync(join(dir, ".env"), [
    "DATACORE_HOME=/tmp/datacore",
    `DATACORE_HTTP_PORT=${DEFAULT_RUNTIME_HTTP_PORT}`,
    `COORDINATOR_HTTP_PORT=${DEFAULT_COORDINATOR_HTTP_PORT}`,
    `GATEWAY_HTTP_PORT=${DEFAULT_GATEWAY_HTTP_PORT}`,
    `PROVIDER_STUB_PORT=${DEFAULT_PROVIDER_STUB_PORT}`,
    `DATACORE_WORKER_BRIDGE_PORT=${DEFAULT_WORKER_BRIDGE_PORT}`,
    "DATACORE_WORKER_BRIDGE_TOKEN=bridge-token",
    "DATACORE_COORDINATOR_AGENT_ID=coordinator-test",
    "DATACORE_LOCAL_WORKER_AGENT_ID=worker-test",
    "DATACORE_GATEWAY_AGENT_ID=gateway-test",
    "DATACORE_GATEWAY_CALLER_AGENT_ID=gateway-caller-test",
    "DATACORE_CLAUDE_DESKTOP_AGENT_ID=claude-desktop-test",
    "DATACORE_CLAUDE_CODE_AGENT_ID=claude-code-lifecycle-operator-test",
    "PROVIDER_STUB_API_KEY=provider-key",
    "",
  ].join("\n"), "utf8");
  writeFileSync(join(dir, "generated/coordinator.env"), "DATACORE_RUNTIME_BEARER_TOKEN=coordinator\n", "utf8");
  writeFileSync(join(dir, "generated/gateway.env"), "DATACORE_RUNTIME_BEARER_TOKEN=gateway\n", "utf8");
  return dir;
}

describe("start-datacore-local support", () => {
  test("starts compose, host bridge, readiness probes, and dashboard", async () => {
    const bundleDir = tempBundle();
    const calls: string[] = [];
    const runner: CommandRunner = (command, args) => {
      calls.push([command, ...args].join(" "));
      if (command === "sh" || (command === "docker" && args.join(" ") === "compose version") || command === "curl") {
        return { status: 0 };
      }
      return { status: 0 };
    };

    await startLocalEdition(bundleDir, runner, {
      startHostWorkerBridge: () => {
        calls.push("startHostWorkerBridge");
      },
      startDashboard: async () => {
        calls.push("startDashboard");
        return "Dashboard listening";
      },
    });

    expect(calls).toContain("docker compose -p datacore-local -f docker-compose.yml up -d");
    expect(calls).toContain(`curl -fsS http://127.0.0.1:${DEFAULT_RUNTIME_HTTP_PORT}/ready`);
    expect(calls).toContain("startHostWorkerBridge");
    expect(calls).toContain(`curl -fsS http://127.0.0.1:${DEFAULT_COORDINATOR_HTTP_PORT}/ready`);
    expect(calls).toContain(`curl -fsS http://127.0.0.1:${DEFAULT_GATEWAY_HTTP_PORT}/ready`);
    expect(calls).toContain("startDashboard");
  });

  test("fails before starting when generated service config is missing", async () => {
    const bundleDir = tempBundle();
    rmSync(join(bundleDir, "generated/gateway.env"));
    const runner: CommandRunner = (command, args) => {
      if (command === "sh" || (command === "docker" && args.join(" ") === "compose version")) return { status: 0 };
      throw new Error(`unexpected call: ${command}`);
    };

    await expect(startLocalEdition(bundleDir, runner)).rejects.toThrow("Missing generated service config");
  });

  test("continues when dashboard startup fails", async () => {
    const bundleDir = tempBundle();
    const originalError = console.error;
    const stderr: string[] = [];
    console.error = (message?: unknown) => {
      stderr.push(String(message));
    };
    try {
      const runner: CommandRunner = (command, args) => {
        if (command === "sh" || (command === "docker" && args.join(" ") === "compose version") || command === "curl") return { status: 0 };
        return { status: 0 };
      };

      await startLocalEdition(bundleDir, runner, {
        startHostWorkerBridge: () => undefined,
        startDashboard: async () => {
          throw new Error("dashboard failed");
        },
      });
    } finally {
      console.error = originalError;
    }

    expect(stderr).toContain("Dashboard did not start; Local Edition is otherwise running.");
  });
});
