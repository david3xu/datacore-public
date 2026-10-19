import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// Runs the real compose stand-in worker (deploy/workers/compose/complete-task.sh)
// against a stub Runtime. The compose proof exercises it only inside Docker;
// this pins both branches in the package test lane.
const REPO_ROOT = resolve(import.meta.dir, "../../..");
const SCRIPT = resolve(REPO_ROOT, "deploy/workers/compose/complete-task.sh");
const WORKER_RUNTIME_ENTRY = resolve(REPO_ROOT, "packages/worker-runtime/src/index.ts");
const FETCH_STUB = resolve(import.meta.dir, "fetch-capture-preload.ts");

interface Captured {
  readonly authorization: string | null;
  readonly body: Record<string, unknown>;
  readonly method: string;
  readonly pathname: string;
}

async function runWorker(
  context: Record<string, unknown>,
  extraEnv: Record<string, string> = { REVIEWER_RUNTIME_TOKEN: "reviewer-token" },
): Promise<{
  readonly captured: Captured[];
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}> {
  const tempDir = mkdtempSync(join(tmpdir(), "worker-runtime-compose-test-"));
  const bunWrapper = join(tempDir, "bun-with-fetch-stub.sh");
  const captureFile = join(tempDir, "requests.jsonl");
  writeFileSync(
    bunWrapper,
    '#!/bin/sh\nexec "$WORKER_RUNTIME_TEST_REAL_BUN" --preload "$WORKER_RUNTIME_TEST_FETCH_STUB" "$@"\n',
  );
  chmodSync(bunWrapper, 0o755);

  try {
    const child = Bun.spawn(["/bin/sh", SCRIPT], {
      env: {
        BUN_BIN: bunWrapper,
        DATACORE_TARGET_AGENT: "reviewer-main",
        DATACORE_TASK_CONTEXT_JSON: JSON.stringify(context),
        DATACORE_TASK_ID: "impl-1-review",
        DATACORE_TASK_PROJECT: "proof-project",
        DATACORE_WORKER_RUNTIME_PACKAGE: WORKER_RUNTIME_ENTRY,
        PATH: process.env.PATH ?? "/usr/bin:/bin",
        WORKER_RUNTIME_TEST_CAPTURE_FILE: captureFile,
        WORKER_RUNTIME_TEST_FETCH_STUB: FETCH_STUB,
        WORKER_RUNTIME_TEST_REAL_BUN: process.execPath,
        WORKER_RUNTIME_TOKEN: "worker-token",
        WORKER_RUNTIME_URL: "http://runtime.test",
        ...extraEnv,
      },
      stderr: "pipe",
      stdout: "pipe",
    });
    const [exitCode, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    return { captured: readCapturedRequests(captureFile), exitCode, stderr, stdout };
  } finally {
    rmSync(tempDir, { force: true, recursive: true });
  }
}

function readCapturedRequests(path: string): Captured[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Captured);
}

describe("compose stand-in worker (complete-task.sh)", () => {
  test("finishes a review task by recording an approved verdict, not by completing it", async () => {
    const result = await runWorker({ phase: "review", review_for: "impl-1" });

    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("reviewed:impl-1-review");
    expect(result.captured).toHaveLength(1);
    expect(result.captured[0]?.method).toBe("POST");
    expect(result.captured[0]?.pathname).toBe("/api/v1/task-review-verdicts");
    // The reviewer's own token: with the worker's token the real Runtime
    // refused the verdict as a source mismatch (full-platform proof, 5f9fea3).
    expect(result.captured[0]?.authorization).toBe("Bearer reviewer-token");
    expect(result.captured[0]?.body).toMatchObject({
      project: "proof-project",
      source: "reviewer-main",
      task_id: "impl-1-review",
      verdict: "approved",
    });
  });

  test("completes any other task through the task update route", async () => {
    const result = await runWorker({ decision_ref: "ADR-1", phase: "implementation" });

    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("completed:impl-1-review");
    expect(result.captured).toHaveLength(1);
    expect(result.captured[0]?.method).toBe("PATCH");
    expect(result.captured[0]?.pathname).toBe("/api/v1/tasks/impl-1-review");
    expect(result.captured[0]?.authorization).toBe("Bearer worker-token");
    expect(result.captured[0]?.body).toMatchObject({
      project: "proof-project",
      source: "reviewer-main",
      status: "completed",
    });
  });

  test("refuses to review without the reviewer's own token, sending nothing", async () => {
    const result = await runWorker({ phase: "review", review_for: "impl-1" }, {});

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("REVIEWER_RUNTIME_TOKEN is required to review as reviewer-main.");
    expect(result.captured).toHaveLength(0);
  });
});
