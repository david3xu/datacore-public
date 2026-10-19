import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseWorkspaceHintDiffDepth } from "../src/config/bridge";
import {
  buildPrompt,
  collectRecentWorkspaceFiles,
  WORKSPACE_HINT_FILE_LIMIT,
  WORKSPACE_HINT_GIT_TIMEOUT_MS,
} from "../src/dispatch/prompt-context";

describe("parseWorkspaceHintDiffDepth", () => {
  test("returns undefined for an unset env var", () => {
    expect(parseWorkspaceHintDiffDepth(undefined)).toBeUndefined();
  });

  test("treats empty string as unset (feature off)", () => {
    expect(parseWorkspaceHintDiffDepth("")).toBeUndefined();
    expect(parseWorkspaceHintDiffDepth("   ")).toBeUndefined();
  });

  test("parses positive integers", () => {
    expect(parseWorkspaceHintDiffDepth("1")).toBe(1);
    expect(parseWorkspaceHintDiffDepth("5")).toBe(5);
    expect(parseWorkspaceHintDiffDepth("100")).toBe(100);
    // Leading/trailing whitespace is allowed and trimmed.
    expect(parseWorkspaceHintDiffDepth("  7  ")).toBe(7);
  });

  test("throws on non-positive integer input", () => {
    // Per the no-fallback-chain / no-hardcoded-default discipline,
    // invalid input must fail loudly rather than silently defaulting.
    expect(() => parseWorkspaceHintDiffDepth("0")).toThrow(/positive integer/);
    expect(() => parseWorkspaceHintDiffDepth("-3")).toThrow(/positive integer/);
    expect(() => parseWorkspaceHintDiffDepth("3.5")).toThrow(/positive integer/);
    expect(() => parseWorkspaceHintDiffDepth("ten")).toThrow(/positive integer/);
    expect(() => parseWorkspaceHintDiffDepth("1e3")).toThrow(/positive integer/);
    expect(() => parseWorkspaceHintDiffDepth("--1")).toThrow(/positive integer/);
  });
});

describe("collectRecentWorkspaceFiles", () => {
  const cleanup: string[] = [];

  afterEach(() => {
    while (cleanup.length > 0) {
      const dir = cleanup.pop();
      if (dir) rmSync(dir, { force: true, recursive: true });
    }
  });

  function freshDir(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    cleanup.push(dir);
    return dir;
  }

  function gitRun(cwd: string, args: readonly string[]): void {
    const result = spawnSync("git", args, {
      cwd,
      // Local identity setup keeps the test hermetic — does not touch
      // the host's git config.
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (result.status !== 0) {
      throw new Error(
        `git ${args.join(" ")} failed: ${result.stderr?.toString() ?? "no stderr"}`,
      );
    }
  }

  test("returns [] when workspace path does not exist", () => {
    const missing = join(tmpdir(), "dc-lever-d-missing-" + Math.random().toString(36).slice(2));
    expect(collectRecentWorkspaceFiles(missing, 5)).toEqual([]);
  });

  test("returns [] when workspace is empty string", () => {
    expect(collectRecentWorkspaceFiles("", 5)).toEqual([]);
  });

  test("returns [] when workspace exists but is not a git repo", () => {
    const dir = freshDir("dc-lever-d-non-git-");
    writeFileSync(join(dir, "some-file.txt"), "hi");
    expect(collectRecentWorkspaceFiles(dir, 5)).toEqual([]);
  });

  test("returns files changed in the last N commits", () => {
    const dir = freshDir("dc-lever-d-real-repo-");
    gitRun(dir, ["init", "--initial-branch=main", "--quiet"]);
    // Commit 1: two files.
    writeFileSync(join(dir, "alpha.ts"), "export const a = 1;\n");
    writeFileSync(join(dir, "beta.ts"), "export const b = 2;\n");
    gitRun(dir, ["add", "alpha.ts", "beta.ts"]);
    gitRun(dir, ["commit", "-m", "first", "--quiet"]);
    // Commit 2: one new file plus an edit of alpha.
    writeFileSync(join(dir, "alpha.ts"), "export const a = 11;\n");
    writeFileSync(join(dir, "gamma.ts"), "export const g = 3;\n");
    gitRun(dir, ["add", "alpha.ts", "gamma.ts"]);
    gitRun(dir, ["commit", "-m", "second", "--quiet"]);

    // depth=1 -> only the last commit's changed files
    const lastOne = collectRecentWorkspaceFiles(dir, 1);
    expect([...lastOne].sort()).toEqual(["alpha.ts", "gamma.ts"]);
  });

  test("returns [] when depth exceeds available history", () => {
    // Empty repo (no commits yet) -> HEAD~N fails -> [].
    // The helper must absorb this gracefully rather than throwing.
    const dir = freshDir("dc-lever-d-empty-repo-");
    gitRun(dir, ["init", "--initial-branch=main", "--quiet"]);
    expect(collectRecentWorkspaceFiles(dir, 5)).toEqual([]);
  });

  test("caps output at WORKSPACE_HINT_FILE_LIMIT entries", () => {
    const dir = freshDir("dc-lever-d-cap-");
    gitRun(dir, ["init", "--initial-branch=main", "--quiet"]);
    writeFileSync(join(dir, "seed.txt"), "seed\n");
    gitRun(dir, ["add", "seed.txt"]);
    gitRun(dir, ["commit", "-m", "seed", "--quiet"]);

    // Generate (limit + 5) tracked files in one commit so the diff
    // produces strictly more files than the cap.
    const overage = 5;
    for (let i = 0; i < WORKSPACE_HINT_FILE_LIMIT + overage; i += 1) {
      writeFileSync(join(dir, `f${i}.txt`), `content ${i}\n`);
    }
    gitRun(dir, ["add", "."]);
    gitRun(dir, ["commit", "-m", "bulk", "--quiet"]);

    const result = collectRecentWorkspaceFiles(dir, 1);
    expect(result).toHaveLength(WORKSPACE_HINT_FILE_LIMIT);
  });

  test("WORKSPACE_HINT_GIT_TIMEOUT_MS is a positive number with sane upper bound", () => {
    // Locks the timeout posture: must be positive (no zero/negative
    // means infinite-wait or instant-cancel) and not absurdly large.
    expect(WORKSPACE_HINT_GIT_TIMEOUT_MS).toBeGreaterThan(0);
    expect(WORKSPACE_HINT_GIT_TIMEOUT_MS).toBeLessThanOrEqual(30_000);
  });
});

describe("buildPrompt workspace-hints fragment (Lever D)", () => {
  // Backwards-compatibility + new-fragment shape tests. The fragment
  // must be additive: omitting the new arg or passing undefined/[]
  // produces the same prompt the older 8-arg callers got.

  function basePrompt(extra?: readonly string[]): string {
    return buildPrompt(
      "T-1",
      "demo",
      "codex-worker@gpt-6-luna",
      "do the work",
      "slice",
      undefined,
      undefined,
      undefined,
      extra,
    );
  }

  test("legacy callers (no 9th arg) get an unchanged prompt", () => {
    const legacy = buildPrompt(
      "T-1",
      "demo",
      "codex-worker@gpt-6-luna",
      "do the work",
      "slice",
    );
    const withUndefined = basePrompt(undefined);
    expect(legacy).toBe(withUndefined);
  });

  test("undefined files -> no RECENT_WORKSPACE_FILES block", () => {
    expect(basePrompt(undefined)).not.toContain("RECENT_WORKSPACE_FILES");
  });

  test("empty array -> no RECENT_WORKSPACE_FILES block", () => {
    expect(basePrompt([])).not.toContain("RECENT_WORKSPACE_FILES");
  });

  test("non-empty list emits a labeled block with indented filenames", () => {
    const prompt = basePrompt(["src/foo.ts", "src/bar.ts", "docs/baz.md"]);
    expect(prompt).toContain("RECENT_WORKSPACE_FILES");
    expect(prompt).toContain("  src/foo.ts");
    expect(prompt).toContain("  src/bar.ts");
    expect(prompt).toContain("  docs/baz.md");
  });

  test("fragment sits in the header region between TASK_TYPE and SUMMARY", () => {
    const prompt = basePrompt(["src/foo.ts"]);
    const taskTypeIdx = prompt.indexOf("TASK_TYPE:");
    const recentIdx = prompt.indexOf("RECENT_WORKSPACE_FILES");
    const summaryIdx = prompt.indexOf("SUMMARY:");
    expect(taskTypeIdx).toBeGreaterThan(-1);
    expect(recentIdx).toBeGreaterThan(taskTypeIdx);
    expect(summaryIdx).toBeGreaterThan(recentIdx);
  });
});
