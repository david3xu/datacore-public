import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { backupLocalEdition } from "./backup-datacore-local";
import type { CommandRunner } from "./local-process";

function createBundle(calls: string[]): {
  readonly bundleDir: string;
  readonly homeDir: string;
  readonly runner: CommandRunner;
} {
  const bundleDir = mkdtempSync(join(tmpdir(), "datacore-backup-local-"));
  const homeDir = join(bundleDir, "home");
  mkdirSync(join(homeDir, "runtime"), { recursive: true });
  mkdirSync(join(homeDir, "postgres"), { recursive: true });
  mkdirSync(join(homeDir, "host-worker-bridge"), { recursive: true });
  writeFileSync(join(homeDir, "llm-usage.jsonl"), '{"ts":"t","request_id":"r"}\n', "utf8");
  writeFileSync(join(bundleDir, ".env"), `DATACORE_HOME=${homeDir}\n`, "utf8");

  const runner: CommandRunner = (command, args) => {
    calls.push([command, ...args].join(" "));
    if (command === "sh" || (command === "docker" && args.join(" ") === "compose version")) return { status: 0 };
    return { status: 0 };
  };

  return { bundleDir, homeDir, runner };
}

describe("backup-datacore-local.sh", () => {
  test("stops compose before writing a timestamped backup archive", () => {
    const calls: string[] = [];
    const fixture = createBundle(calls);
    try {
      const archivePath = backupLocalEdition(
        fixture.bundleDir,
        undefined,
        fixture.runner,
        new Date(2026, 4, 8, 13, 59, 23),
      );
      expect(archivePath).toBe(join(fixture.bundleDir, "backups", "datacore-local-backup-20260508-135923.tar.gz"));
      expect(existsSync(join(fixture.bundleDir, "backups"))).toBe(true);
      expect(calls).toContain("docker compose -p datacore-local -f docker-compose.yml stop runtime coordinator gateway provider postgres");
      expect(calls.some((call) => call.startsWith(`tar -C ${fixture.homeDir} -czf ${archivePath}`))).toBe(true);
      expect(calls.some((call) => call.includes("runtime") && call.includes("postgres") && call.includes(".datacore-backup-manifest.json"))).toBe(true);
    } finally {
      rmSync(fixture.bundleDir, { force: true, recursive: true });
    }
  });

  test("uses an explicit archive path when one is provided", () => {
    const calls: string[] = [];
    const fixture = createBundle(calls);
    const archivePath = join(fixture.bundleDir, "custom.tar.gz");
    try {
      expect(backupLocalEdition(fixture.bundleDir, archivePath, fixture.runner)).toBe(archivePath);
      expect(calls.some((call) => call.startsWith(`tar -C ${fixture.homeDir} -czf ${archivePath}`))).toBe(true);
    } finally {
      rmSync(fixture.bundleDir, { force: true, recursive: true });
    }
  });
});
