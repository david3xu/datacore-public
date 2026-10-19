import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createObservation } from "../../src/client-cutover/observation/create";
import { summarizeCurrentCutover } from "../../src/client-cutover/cutover-summary";
import { observationMarkdown } from "../../src/client-cutover/observation/markdown";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = join(tmpdir(), `datacore-ready1-observation-${crypto.randomUUID()}`);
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

describe("READY1 observation", () => {
  test("summarizes the current client cutover audit", () => {
    const root = tempDir();
    const summaryPath = join(root, ".tmp", "ready1-client-reaudit", "summary.json");
    write(summaryPath, JSON.stringify({ status: "ok", expected_url: "http://127.0.0.1:52740/mcp", ready_clients: ["codex"] }));

    expect(summarizeCurrentCutover(root)).toMatchObject({
      exists: true,
      path: summaryPath,
      status: "ok",
      ready_clients: ["codex"],
    });
  });

  test("writes observation artifacts without mutating fallback state", async () => {
    const root = tempDir();
    const workspaceRoot = join(root, "Developer");
    const platformRoot = join(workspaceRoot, "datacore-platform");
    const outDir = join(platformRoot, ".tmp", "ready1-observation");
    const docOut = join(platformRoot, "docs", "operations", "dcp-ready1-parallel-observation.md");
    mkdirSync(platformRoot, { recursive: true });
    write(join(platformRoot, ".tmp", "ready1-client-reaudit", "summary.json"), JSON.stringify({ status: "ok", ready_clients: ["codex"], blocked_clients: [], missing_clients: [] }));

    const result = await createObservation({
      workspaceRoot,
      platformRoot,
      runtimeUrl: "http://127.0.0.1:43123",
      outDir,
      docOut,
      now: new Date("2026-05-03T00:00:00Z"),
      probeReady: async (url) => ({
        ok: true,
        url,
        status: 200,
        status_code: 200,
        latency_ms: 1,
        body: {
          event_count: 3,
          version: "test",
        },
      }),
    });

    expect(result.outPath.endsWith("observation-20260503T000000Z.json")).toBe(true);
    expect(existsSync(result.outPath)).toBe(true);
    expect(readFileSync(join(outDir, "LATEST"), "utf8").trim()).toBe(result.outPath);
    expect(readFileSync(docOut, "utf8")).toContain("Candidate Runtime event count: `3`");
  });

  test("renders probe event details", () => {
    const markdown = observationMarkdown({
      captured_at: "now",
      candidate_runtime: { url: "u", ok: true, body: { event_count: 1, version: "v" } },
      cutover_audit_summary: { status: "ok", ready_clients: [], blocked_clients: [], missing_clients: [], path: "p" },
      old_live_git_state: { path: "old", exists: true, head_short: "abc", dirty: false, status_hash: "hash" },
      datacore_probe_events: [{ type: "task_start", event_id: "evt", timestamp: "ts" }],
    });
    expect(markdown).toContain("`task_start` event id `evt` at `ts`");
  });
});
