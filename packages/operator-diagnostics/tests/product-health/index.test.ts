import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { parseProductHealthArgs } from "../../src/product-health/args.ts";
import { gatesForLane, selectProductHealthLanes } from "../../src/product-health/lanes.ts";
import { resolveProductHealthPaths, runProductHealth } from "../../src/product-health/run.ts";
import { readReadinessEvents, recordReadinessEvent, summarizeReadinessEvents } from "../../src/product-readiness/events.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const path = tempDirs.pop();
    if (path) rmSync(path, { force: true, recursive: true });
  }
});

describe("product-health CLI", () => {
  test("defaults to the quick lane", () => {
    expect(selectProductHealthLanes(parseProductHealthArgs([]))).toEqual(["quick"]);
    expect(selectProductHealthLanes(parseProductHealthArgs(["--artifact", "--release"]))).toEqual(["artifact", "release"]);
  });

  test("runs package tests once through the aggregate quick-lane gate", () => {
    const packageTestGates = gatesForLane("quick", "/unused")
      .filter(({ command }) => command.startsWith("bun test packages"));
    expect(packageTestGates).toEqual([{
      command: "bun test packages",
      gate: "workspace package suites",
      severity: "blocked",
    }]);
  });

  test("ci mode upgrades warnings to blocked", () => {
    const summary = summarizeReadinessEvents([
      {
        command: "echo missing bundle",
        gate: "local edition bundle present",
        log: "local-edition-bundle-present.log",
        message: "failed",
        severity: "warning",
        status: "fail",
      },
    ], true);

    expect(summary.verdict).toBe("blocked");
    expect(summary.counts).toEqual({
      blocked: 0,
      passed: 0,
      total: 1,
      warnings: 1,
    });
  });

  test("records stable events through the shared package surface", () => {
    const rootDir = mkdtempSync(join(tmpdir(), "datacore-product-health-events-"));
    tempDirs.push(rootDir);
    const eventsPath = join(rootDir, "events.jsonl");

    recordReadinessEvent(eventsPath, {
      command: "true",
      gate: "docs",
      log: "docs.log",
      message: "passed",
      severity: "blocked",
      status: "pass",
    });
    recordReadinessEvent(eventsPath, {
      command: "false",
      gate: "bundle",
      log: "bundle.log",
      message: "failed",
      severity: "warning",
      status: "fail",
    });

    const events = readReadinessEvents(eventsPath);
    expect(events).toHaveLength(2);
    expect(summarizeReadinessEvents(events, false).verdict).toBe("warning");
    expect(summarizeReadinessEvents(events, true).verdict).toBe("blocked");
  });

  test("writes artifacts and summaries through injected dependencies", async () => {
    const rootDir = mkdtempSync(join(tmpdir(), "datacore-product-health-"));
    tempDirs.push(rootDir);
    const logs: string[] = [];
    const commands: string[] = [];
    const releaseBarCommand = 'cd services/runtime && : "${DATACORE_RB_HOST_PORT:?DATACORE_RB_HOST_PORT must be set explicitly}" && bun run release-bar';
    const paths = resolveProductHealthPaths(rootDir);

    const exitCode = await runProductHealth(
      { ciMode: false, rootDir, runArtifact: false, runLocalEdition: false, runQuick: false, runRelease: true },
      {
        buildSupportBundle(args) {
          expect(args.healthDir).toBe(paths.artifactDir);
          expect(args.outDir).toBe(paths.artifactDir);
          return join(args.outDir, "bundle.tar.gz");
        },
        createTaskDrafts(args) {
          expect(args.events).toBe(paths.eventsPath);
          expect(args.summary).toBe(paths.summaryPath);
          writeFileSync(args.jsonOut, "{\n  \"tasks\": []\n}\n", "utf8");
          writeFileSync(args.markdownOut, "# Drafts\n", "utf8");
          return { draftCount: 1 };
        },
        log(message) {
          logs.push(message);
        },
        async runCommand(input) {
          commands.push(input.command);
          writeFileSync(input.logPath, `${input.command}\n`, "utf8");
          return input.command !== releaseBarCommand;
        },
      },
    );

    const summary = JSON.parse(readFileSync(paths.summaryPath, "utf8")) as { verdict: string; counts: { total: number }; failures: Array<{ gate: string }> };
    const events = readFileSync(paths.eventsPath, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { gate: string; status: string });

    expect(exitCode).toBe(1);
    expect(commands[0]).toBe(releaseBarCommand);
    expect(events).toHaveLength(7);
    expect(events[0]).toEqual(expect.objectContaining({
      gate: "runtime release bar",
      status: "fail",
    }));
    expect(summary.verdict).toBe("blocked");
    expect(summary.counts.total).toBe(7);
    expect(summary.failures[0]?.gate).toBe("runtime release bar");
    expect(logs).toContain(JSON.stringify(summary, null, 2));
    expect(readFileSync(paths.exitCodePath, "utf8")).toBe("1\n");
    expect(logs).toContain("== Product health: release lane ==");
    expect(logs).toContain(`  blocked (see ${join(paths.artifactDir, "runtime_release_bar.log")})`);
  });
});
