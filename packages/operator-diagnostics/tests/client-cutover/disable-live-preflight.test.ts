import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "@datacore/operator-diagnostics/ready1-disable-live-preflight";
import { runPreflight } from "../../src/client-cutover/disable-live-preflight/index";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = join(tmpdir(), `datacore-ready1-preflight-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  tempDirs.push(dir);
  return dir;
}

function write(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text, "utf8");
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("READY1 disablement preflight", () => {
  test("uses shared value parsing while preserving the allow-blocked switch", () => {
    const root = tempDir();
    const firstOutput = join(root, "first-output");
    const lastOutput = join(root, "last-output");

    const exitCode = main([
      "--platform-root", root,
      "--out-dir", firstOutput,
      "ignored-positional",
      "--out-dir", lastOutput,
      "--allow-blocked",
    ]);

    expect(exitCode).toBe(0);
    expect(existsSync(join(firstOutput, "summary.json"))).toBe(false);
    expect(existsSync(join(lastOutput, "summary.json"))).toBe(true);
    expect(() => main(["--platform-root"])).toThrow("--platform-root requires a value");
  });

  test("writes blocked evidence and honors allow-blocked callers", () => {
    const root = tempDir();
    const result = runPreflight({
      root,
      outDir: join(root, ".tmp", "ready1-disable-live-preflight"),
      allowBlocked: true,
    });

    expect(result.verdict).toBe("blocked");
    const summary = JSON.parse(readFileSync(result.summaryPath, "utf8"));
    expect(summary.non_mutating).toBe(true);
    expect(summary.checks).toHaveLength(7);
    expect(readFileSync(result.markdownPath, "utf8")).toContain("## Blocked Action");
  });

  test("returns ready when all required evidence is present", () => {
    const root = tempDir();
    const snapshotDir = join(root, ".tmp", "ready1-live-snapshot", "20260503T000000Z");
    const observationPath = join(root, ".tmp", "ready1-observation", "observation.json");
    mkdirSync(snapshotDir, { recursive: true });
    writeFileSync(join(snapshotDir, "manifest.json"), "{}\n", "utf8");
    writeFileSync(join(snapshotDir, "ROLLBACK.md"), "rollback\n", "utf8");
    write(join(root, ".tmp", "ready1-live-snapshot", "LATEST"), `${snapshotDir}\n`);
    write(observationPath, "{}\n");
    write(join(root, ".tmp", "ready1-observation", "LATEST"), `${observationPath}\n`);
    write(join(root, ".tmp", "ready1-client-reaudit", "summary.json"), JSON.stringify({ status: "ok", blocked_clients: [], missing_clients: [] }));
    write(join(root, "docs", "operations", "dcp-ready1-live-fallback-snapshot.md"), "`DCP-READY1-1` is complete\n");
    write(join(root, "docs", "operations", "dcp-ready1-parallel-observation.md"), "Verdict: `complete`\nOld live status hash stable: `True`\n`DCP-READY1-2` is complete\n");
    write(join(root, "docs", "operations", "dcp-ready1-product-health-bar.md"), "Quick lane: `ready`\nArtifact lane: `ready`\nLocal Edition lane: `ready`\n`DCP-READY1-3` is complete\n");
    write(join(root, "docs", "operations", "dcp-ready1-live-client-reaudit.md"), "Status: `ok`\n`DCP-READY1-4` is complete\n");
    write(join(root, "docs", "operations", "live-datacore-cutover-readiness.md"), "## Current Verdict\n**`ready`**\n");

    const result = runPreflight({
      root,
      outDir: join(root, ".tmp", "ready1-disable-live-preflight"),
      approvedBy: "David",
      rollbackStatement: "Restore the previous live MCP client configs from the rollback snapshot.",
      allowBlocked: false,
    });

    expect(result.verdict).toBe("ready");
    expect(readFileSync(result.markdownPath, "utf8")).not.toContain("## Blocked Action");
  });
});
