import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { stopLocalEdition } from "./stop-datacore-local";
import type { CommandRunner } from "./local-process";

function createBundle(): string {
  const bundleDir = mkdtempSync(join(tmpdir(), "datacore-stop-local-"));
  return bundleDir;
}

function runnerFor(options: { readonly calls: string[] }): CommandRunner {
  return (command, args) => {
    options.calls.push([command, ...args].join(" "));
    if (command === "sh" || (command === "docker" && args.join(" ") === "compose version")) return { status: 0 };
    return { status: 0 };
  };
}

describe("stop-datacore-local.sh", () => {
  test("reports success only when host-managed helpers and compose stop cleanly", async () => {
    const bundleDir = createBundle();
    const calls: string[] = [];
    try {
      await stopLocalEdition(bundleDir, runnerFor({ calls }), {
        stopDashboard: async () => {
          calls.push("stopDashboard");
          return "Dashboard is stopped.";
        },
        stopHostWorkerBridge: async () => {
          calls.push("stopHostWorkerBridge");
          return "Host worker bridge is stopped.";
        },
        stopCostMiddleware: async () => {
          calls.push("stopCostMiddleware");
          return "Cost middleware is stopped.";
        },
      });
      expect(calls).toContain("stopDashboard");
      expect(calls).toContain("stopHostWorkerBridge");
      expect(calls).toContain("stopCostMiddleware");
      expect(calls).toContain("docker compose -p datacore-local -f docker-compose.yml stop");
    } finally {
      rmSync(bundleDir, { force: true, recursive: true });
    }
  });

  test("still stops compose but exits nonzero when helper shutdown fails", async () => {
    const bundleDir = createBundle();
    const calls: string[] = [];
    const stderr: string[] = [];
    const originalError = console.error;
    console.error = (message?: unknown) => {
      stderr.push(String(message));
    };
    try {
      await expect(stopLocalEdition(bundleDir, runnerFor({ calls }), {
        stopDashboard: async () => {
          throw new Error("dashboard failed");
        },
        stopHostWorkerBridge: async () => "Host worker bridge is stopped.",
        stopCostMiddleware: async () => "Cost middleware is stopped.",
      })).rejects.toThrow("compose services stopped, but one or more host-managed helpers failed to stop");
      expect(stderr).toContain("Dashboard shutdown failed.");
      expect(calls).toContain("docker compose -p datacore-local -f docker-compose.yml stop");
    } finally {
      console.error = originalError;
      rmSync(bundleDir, { force: true, recursive: true });
    }
  });
});
