// A worker that does the work and exits without calling update_task leaves its
// task runnable. The lease expires, Coordinator correctly re-dispatches, and the
// retry starts blind: nothing tells it the workspace already holds finished
// work.
//
// That happened twice on 2026-08-28. Once a second worker rebuilt evlog from
// scratch. Once, on datacore-semver-20260828, it was stopped by hand with four
// minutes to spare -- the repo already had 8 files, 27 passing tests and a
// pushed commit, and the dispatch would have said none of it.

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { buildPrompt, readPriorAttemptState } from "../src/dispatch/prompt-context";
import { buildDispatchCommand } from "../src/workers/launch";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { force: true, recursive: true }); });

function repoWithCommit(): string {
  const dir = mkdtempSync(join(tmpdir(), "prior-attempt-"));
  dirs.push(dir);
  const git = (...args: string[]) =>
    Bun.spawnSync({ cmd: ["git", ...args], cwd: dir, stderr: "pipe", stdout: "pipe" });
  git("init", "-q");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "T");
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src/index.ts"), "export const x = 1;\n", "utf8");
  git("add", "-A");
  git("commit", "-q", "-m", "initial: semver precedence CLI");
  return dir;
}

describe("a new_repo retry is not failed for having made progress", () => {
  test("waives the empty-target precondition on attempt > 1 and still emits the hint", () => {
    // The precondition stops new-repo work overwriting somebody's project. But a
    // retry can never satisfy it: attempt 1 creating the repo is exactly what
    // makes attempt 2 violate it. On 2026-08-28 lifecycle-impl-eypctt4r lost its
    // outcome three times, every retry threw here, and the throw was swallowed --
    // so PREVIOUS_ATTEMPT appeared in none of four dispatches while its own
    // integration test passed. That test used a plain workspace payload, so this
    // validation never ran. This one uses the real shape.
    const repo = repoWithCommit();
    const payload = {
      agent_id: "codex@azure-gpt-5.4",
      attempt: 2,
      project: "datacore-platform",
      summary: "Build it",
      task_id: "new-repo-retry-001",
      task_type: "workspace.new_repo",
      workspace_intent: {
        forbiddenPaths: ["/Users/nobody/forbidden"],
        kind: "new_repo",
        targetGithubRepo: "owner/repo",
        targetRepoPath: repo,
      },
    };

    const root = mkdtempSync(join(tmpdir(), "prior-attempt-bin-"));
    dirs.push(root);
    const codexBin = join(root, "codex-azure");
    writeFileSync(codexBin, "#!/bin/sh\nexit 0\n", { mode: 0o755 });

    const priorBin = process.env.DATACORE_CODEX_AZURE_BIN;
    process.env.DATACORE_CODEX_AZURE_BIN = codexBin;
    try {
      const [command] = buildDispatchCommand(payload as never);
      const prompt = command[command.length - 1] as string;
      expect(prompt).toContain("PREVIOUS_ATTEMPT");
      expect(prompt).toContain(repo);
      expect(prompt).toContain("initial: semver precedence CLI");
    } finally {
      if (priorBin === undefined) delete process.env.DATACORE_CODEX_AZURE_BIN;
      else process.env.DATACORE_CODEX_AZURE_BIN = priorBin;
    }
  });

  test("still refuses a non-empty target on the FIRST attempt", () => {
    // The waiver must be retry-only. A first attempt pointed at somebody's
    // existing project is the case the precondition exists for.
    const repo = repoWithCommit();
    const payload = {
      agent_id: "codex@azure-gpt-5.4",
      attempt: 1,
      project: "datacore-platform",
      summary: "Build it",
      task_id: "new-repo-first-001",
      task_type: "workspace.new_repo",
      workspace_intent: {
        forbiddenPaths: ["/Users/nobody/forbidden"],
        kind: "new_repo",
        targetGithubRepo: "owner/repo",
        targetRepoPath: repo,
      },
    };
    expect(() => buildDispatchCommand(payload as never)).toThrow(/must be absent or contain only OS metadata/);
  });
});

describe("a retry is told what the previous attempt left behind", () => {
  test("reports HEAD, subject and tracked files from a finished workspace", () => {
    const state = readPriorAttemptState(2, repoWithCommit());
    expect(state?.attempt).toBe(2);
    expect(state?.head).toMatch(/^[0-9a-f]{40}$/);
    expect(state?.headSubject).toBe("initial: semver precedence CLI");
    expect(state?.trackedFiles).toBe(1);
    expect(state?.dirtyFiles).toBe(0);
  });

  test("says nothing on the first attempt, which is the common case", () => {
    expect(readPriorAttemptState(1, repoWithCommit())).toBeUndefined();
  });

  test("degrades to naming the path when the workspace does not exist", () => {
    const state = readPriorAttemptState(2, "/definitely/not/a/workspace");
    expect(state).toEqual({ attempt: 2, workspace: "/definitely/not/a/workspace" });
  });

  test("degrades when the workspace is not a git repository", () => {
    const dir = mkdtempSync(join(tmpdir(), "prior-attempt-plain-"));
    dirs.push(dir);
    const state = readPriorAttemptState(2, dir);
    // No head, but the path is still reported so the worker can look.
    expect(state?.workspace).toBe(dir);
    expect(state?.head).toBeUndefined();
  });

  test("the prompt tells the worker to verify before rebuilding", () => {
    const state = readPriorAttemptState(2, repoWithCommit());
    const prompt = buildPrompt("t-1", "p", "claude-worker@haiku", "Build it", "task",
      undefined, undefined, undefined, undefined, state);

    expect(prompt).toContain("PREVIOUS_ATTEMPT");
    expect(prompt).toContain("attempt 2");
    expect(prompt).toContain("initial: semver precedence CLI");
    expect(prompt).toContain("BEFORE building anything");
    expect(prompt).toContain("do not rebuild it");
    expect(prompt).toContain("Do not force-push");
  });

  test("a first-attempt prompt is unchanged", () => {
    const prompt = buildPrompt("t-1", "p", "claude-worker@haiku", "Build it", "task");
    expect(prompt).not.toContain("PREVIOUS_ATTEMPT");
  });
});
