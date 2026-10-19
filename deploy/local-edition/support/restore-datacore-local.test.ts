import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { restoreLocalEdition } from "./restore-datacore-local";
import type { CommandRunner } from "./local-process";

function createBundle(options: {
  readonly calls: string[];
  readonly dashboardExitCode?: number;
  readonly hostBridgeExitCode?: number;
}): {
  readonly bundleDir: string;
  readonly archivePath: string;
  readonly dataMarker: string;
  readonly homeDir: string;
  readonly runner: CommandRunner;
} {
  const bundleDir = mkdtempSync(join(tmpdir(), "datacore-restore-local-"));
  const homeDir = join(bundleDir, "home");
  const runtimeDir = join(homeDir, "runtime");
  const postgresDir = join(homeDir, "postgres");
  const archivePath = join(bundleDir, "backup.tar.gz");
  const dataMarker = join(runtimeDir, "existing.txt");
  mkdirSync(runtimeDir, { recursive: true });
  mkdirSync(postgresDir, { recursive: true });

  writeFileSync(join(bundleDir, ".env"), `DATACORE_HOME=${homeDir}\n`, "utf8");
  writeFileSync(archivePath, "fake archive", "utf8");
  writeFileSync(dataMarker, "existing runtime data", "utf8");
  writeFileSync(join(postgresDir, "existing.txt"), "existing postgres data", "utf8");

  const runner: CommandRunner = (command, args) => {
    options.calls.push([command, ...args].join(" "));
    if (command === "sh" || (command === "docker" && args.join(" ") === "compose version")) return { status: 0 };
    if (command.endsWith("stop-dashboard.sh")) return { status: options.dashboardExitCode ?? 0 };
    if (command.endsWith("stop-host-worker-bridge.sh")) return { status: options.hostBridgeExitCode ?? 0 };
    if (command === "tar") {
      mkdirSync(join(homeDir, "runtime"), { recursive: true });
      mkdirSync(join(homeDir, "postgres"), { recursive: true });
      writeFileSync(join(homeDir, "runtime", "restored.txt"), "restored\n", "utf8");
      writeFileSync(join(homeDir, "postgres", "restored.txt"), "restored\n", "utf8");
      return { status: 0 };
    }
    return { status: 0 };
  };

  return { bundleDir, archivePath, dataMarker, homeDir, runner };
}

describe("restore-datacore-local.sh", () => {
  test("stops host-managed helpers before replacing runtime and postgres data", async () => {
    const calls: string[] = [];
    const fixture = createBundle({ calls });
    try {
      await restoreLocalEdition(fixture.bundleDir, fixture.archivePath, fixture.runner, {
        stopDashboard: async () => {
          calls.push("stopDashboard");
          return "Dashboard is stopped.";
        },
        stopHostWorkerBridge: async () => {
          calls.push("stopHostWorkerBridge");
          return "Host worker bridge is stopped.";
        },
        readBackupManifest: () => ({
          version: 1,
          created_at: "2026-06-13T00:00:00.000Z",
          datacore_home: fixture.homeDir,
          paths: ["runtime", "postgres"],
        }),
        verifyArchivePaths: () => {},
      });
      expect(calls).toContain("stopDashboard");
      expect(calls).toContain("stopHostWorkerBridge");
      expect(calls).toContain("docker compose -p datacore-local -f docker-compose.yml stop runtime coordinator gateway provider postgres");
      expect(calls).toContain(`tar -C ${fixture.homeDir} -xzf ${fixture.archivePath}`);
      expect(existsSync(fixture.dataMarker)).toBe(false);
      expect(readFileSync(join(fixture.homeDir, "runtime", "restored.txt"), "utf8")).toBe("restored\n");
    } finally {
      rmSync(fixture.bundleDir, { force: true, recursive: true });
    }
  });

  test("stops compose but refuses to replace data when a host-managed helper fails", async () => {
    const calls: string[] = [];
    const stderr: string[] = [];
    const originalError = console.error;
    console.error = (message?: unknown) => {
      stderr.push(String(message));
    };
    const fixture = createBundle({ calls, dashboardExitCode: 1 });
    try {
      await expect(restoreLocalEdition(fixture.bundleDir, fixture.archivePath, fixture.runner, {
        stopDashboard: async () => {
          throw new Error("dashboard failed");
        },
        stopHostWorkerBridge: async () => "Host worker bridge is stopped.",
      })).rejects.toThrow("Restore aborted: one or more host-managed helpers failed to stop; data was not replaced.");
      expect(stderr).toContain("Dashboard shutdown failed.");
      expect(calls).toContain("docker compose -p datacore-local -f docker-compose.yml stop runtime coordinator gateway provider postgres");
      expect(existsSync(fixture.dataMarker)).toBe(true);
      expect(calls.some((call) => call.startsWith("tar "))).toBe(false);
    } finally {
      console.error = originalError;
      rmSync(fixture.bundleDir, { force: true, recursive: true });
    }
  });
});
