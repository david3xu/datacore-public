import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLiveSnapshot } from "../../src/client-cutover/live-snapshot/index";
import { redact } from "../../src/client-cutover/live-snapshot/redaction";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = join(tmpdir(), `datacore-ready1-snapshot-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("READY1 live snapshot", () => {
  test("redacts nested secrets and bearer values", () => {
    expect(redact({ token: "abc", nested: { command: "Bearer secret-token" } })).toEqual({
      token: "<redacted>",
      nested: { command: "Bearer <redacted>" },
    });
  });

  test("creates manifest, latest pointer, and rollback guide", () => {
    const root = tempDir();
    const workspaceRoot = join(root, "Developer");
    const platformRoot = join(workspaceRoot, "datacore-platform");
    const outRoot = join(platformRoot, ".tmp", "ready1-live-snapshot");
    mkdirSync(platformRoot, { recursive: true });

    const result = createLiveSnapshot({
      workspaceRoot,
      platformRoot,
      outRoot,
      now: new Date("2026-05-03T00:00:00Z"),
    });

    expect(result.snapshotDir.endsWith("20260503T000000Z")).toBe(true);
    expect(existsSync(result.manifestPath)).toBe(true);
    expect(readFileSync(join(outRoot, "LATEST"), "utf8").trim()).toBe(result.snapshotDir);
    expect(readFileSync(result.rollbackPath, "utf8")).toContain("This snapshot did not stop, start, repoint, or disable any service.");
    expect(JSON.parse(readFileSync(result.manifestPath, "utf8")).non_mutating).toBe(true);
  });
});
