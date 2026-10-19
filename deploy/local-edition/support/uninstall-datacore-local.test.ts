import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { uninstallLocalEdition } from "./uninstall-datacore-local";
import type { CommandRunner } from "./local-process";

function createBundle(calls: string[]): {
  readonly bundleDir: string;
  readonly homeDir: string;
  readonly runner: CommandRunner;
} {
  const bundleDir = mkdtempSync(join(tmpdir(), "datacore-uninstall-local-"));
  const homeDir = join(bundleDir, "home");
  mkdirSync(homeDir, { recursive: true });
  writeFileSync(join(bundleDir, ".env"), `DATACORE_HOME=${homeDir}\n`, "utf8");

  const runner: CommandRunner = (command, args) => {
    calls.push([command, ...args].join(" "));
    if (command === "sh" || (command === "docker" && args.join(" ") === "compose version")) return { status: 0 };
    return { status: 0 };
  };

  return { bundleDir, homeDir, runner };
}

describe("uninstall-datacore-local.sh", () => {
  test("stops host helpers and removes containers while keeping data by default", async () => {
    const calls: string[] = [];
    const fixture = createBundle(calls);
    try {
      await uninstallLocalEdition(fixture.bundleDir, [], fixture.runner, {
        stopDashboard: async () => {
          calls.push("stopDashboard");
          return "Dashboard is stopped.";
        },
        stopHostWorkerBridge: async () => {
          calls.push("stopHostWorkerBridge");
          return "Host worker bridge is stopped.";
        },
      });
      expect(calls).toContain("stopDashboard");
      expect(calls).toContain("stopHostWorkerBridge");
      expect(calls).toContain("docker compose -p datacore-local -f docker-compose.yml down --remove-orphans");
      expect(existsSync(fixture.homeDir)).toBe(true);
    } finally {
      rmSync(fixture.bundleDir, { force: true, recursive: true });
    }
  });

  test("purges Datacore data only when --purge-data is provided", async () => {
    const calls: string[] = [];
    const fixture = createBundle(calls);
    try {
      await uninstallLocalEdition(fixture.bundleDir, ["--purge-data"], fixture.runner, {
        stopDashboard: async () => "Dashboard is stopped.",
        stopHostWorkerBridge: async () => "Host worker bridge is stopped.",
      });
      expect(existsSync(fixture.homeDir)).toBe(false);
      expect(calls).toContain("docker compose -p datacore-local -f docker-compose.yml down --remove-orphans");
    } finally {
      rmSync(fixture.bundleDir, { force: true, recursive: true });
    }
  });
});
