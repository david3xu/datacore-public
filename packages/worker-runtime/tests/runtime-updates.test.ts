import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  appendWorkerSessionEventMain,
  recordReviewVerdictMain,
  updateTaskFromPayloadFileMain,
} from "../src/runtime-updates.ts";

interface RequestCapture {
  readonly body: string;
  readonly headers: Headers;
  readonly method: string;
  readonly pathname: string;
}

async function withRuntimeFetchStub(
  status: number,
  run: (runtimeUrl: string, captures: RequestCapture[]) => Promise<void>,
): Promise<void> {
  const captures: RequestCapture[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    captures.push({
      body: String(init?.body ?? ""),
      headers: new Headers(init?.headers),
      method: init?.method ?? "GET",
      pathname: url.pathname,
    });
    return new Response(status === 200 ? "{}" : "created", { status });
  }) as typeof fetch;

  try {
    await run("http://runtime.test", captures);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

describe("@datacore/worker-runtime", () => {
  test("updates task from payload file via runtime patch", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "worker-runtime-update-"));
    const payloadPath = join(tempDir, "payload.json");
    writeFileSync(payloadPath, JSON.stringify({ content: "ok", status: "in_progress" }));

    await withRuntimeFetchStub(200, async (runtimeUrl, captures) => {
      const exitCode = await updateTaskFromPayloadFileMain([
        "--payload-file", payloadPath,
        "--task-id", "task-123",
        "--runtime-url", `${runtimeUrl}/`,
        "--runtime-token", "token-123",
        "--forwarded-agent", "codex",
      ]);

      expect(exitCode).toBe(0);
      expect(captures).toHaveLength(1);
      expect(captures[0]?.method).toBe("PATCH");
      expect(captures[0]?.pathname).toBe("/api/v1/tasks/task-123");
      expect(captures[0]?.headers.get("authorization")).toBe("Bearer token-123");
      expect(captures[0]?.headers.get("x-datacore-forwarded-agent")).toBe("codex");
      expect(JSON.parse(captures[0]?.body ?? "{}")).toEqual({ content: "ok", status: "in_progress" });
    });

    rmSync(tempDir, { force: true, recursive: true });
  });

  test("appends worker_session event with resume context", async () => {
    await withRuntimeFetchStub(201, async (runtimeUrl, captures) => {
      const exitCode = await appendWorkerSessionEventMain([
        "--runtime-url", runtimeUrl,
        "--runtime-token", "token-456",
        "--project", "proj-a",
        "--external-session-id", "thread-42",
        "--tool", "codex",
        "--task-id", "task-9",
        "--opened-at", "2026-05-10T00:00:00.000Z",
        "--last-used-at", "2026-05-10T00:01:00.000Z",
        "--source", "codex",
        "--content", "session active",
        "--resumed", "true",
      ]);

      expect(exitCode).toBe(0);
      expect(captures).toHaveLength(1);
      expect(captures[0]?.method).toBe("POST");
      expect(captures[0]?.pathname).toBe("/api/v1/events");
      expect(captures[0]?.headers.get("authorization")).toBe("Bearer token-456");

      const payload = JSON.parse(captures[0]?.body ?? "{}");
      expect(payload.type).toBe("worker_session");
      expect(payload.project).toBe("proj-a");
      expect(payload.context.external_session_id).toBe("thread-42");
      expect(payload.context.last_resumed_at).toBe("2026-05-10T00:01:00.000Z");
    });
  });

  test("appends worker_session close event with state=closed and closed_at", async () => {
    await withRuntimeFetchStub(201, async (runtimeUrl, captures) => {
      const exitCode = await appendWorkerSessionEventMain([
        "--runtime-url", runtimeUrl,
        "--runtime-token", "token-789",
        "--project", "proj-b",
        "--external-session-id", "thread-99",
        "--tool", "codex-azure",
        "--task-id", "task-21",
        "--opened-at", "2026-05-10T00:00:00.000Z",
        "--last-used-at", "2026-05-10T00:05:00.000Z",
        "--closed-at", "2026-05-10T00:05:00.000Z",
        "--source", "codex@azure-gpt-5.4",
        "--content", "session closed",
        "--state", "closed",
        "--resume-supported", "true",
      ]);

      expect(exitCode).toBe(0);
      expect(captures).toHaveLength(1);
      expect(captures[0]?.method).toBe("POST");
      expect(captures[0]?.pathname).toBe("/api/v1/events");

      const payload = JSON.parse(captures[0]?.body ?? "{}");
      expect(payload.type).toBe("worker_session");
      expect(payload.context.state).toBe("closed");
      expect(payload.context.closed_at).toBe("2026-05-10T00:05:00.000Z");
      expect(payload.context.external_session_id).toBe("thread-99");
      expect(payload.context.tool).toBe("codex-azure");
      expect(payload.context.task_id).toBe("task-21");
      expect(payload.context.resume_supported).toBe(true);
      // Closed events must NOT carry last_resumed_at unless --resumed
      // true was explicitly passed; this run did not pass --resumed.
      expect(payload.context.last_resumed_at).toBeUndefined();
    });
  });

  test("appends worker_session close event with defaulted closed_at", async () => {
    await withRuntimeFetchStub(201, async (runtimeUrl, captures) => {
      const before = Date.now();
      const exitCode = await appendWorkerSessionEventMain([
        "--runtime-url", runtimeUrl,
        "--runtime-token", "token-default-closed-at",
        "--project", "proj-c",
        "--external-session-id", "thread-default",
        "--tool", "codex-azure",
        "--task-id", "task-default",
        "--opened-at", "2026-05-10T00:00:00.000Z",
        "--last-used-at", "2026-05-10T00:05:00.000Z",
        "--source", "codex@azure-gpt-5.4",
        "--content", "session closed without explicit closed_at",
        "--state", "closed",
        "--resume-supported", "true",
      ]);
      const after = Date.now();

      expect(exitCode).toBe(0);
      const payload = JSON.parse(captures[0]?.body ?? "{}");
      // closed_at defaults to "now" at write time; bracket it within
      // the test's wall-clock window so we know the default fired.
      expect(payload.context.state).toBe("closed");
      const closedAtMs = Date.parse(payload.context.closed_at);
      expect(Number.isNaN(closedAtMs)).toBe(false);
      expect(closedAtMs).toBeGreaterThanOrEqual(before);
      expect(closedAtMs).toBeLessThanOrEqual(after);
    });
  });

  test("appends worker_session stale event", async () => {
    // Stale-state writes were formerly rejected by this helper on
    // the theory that staleness was a Coordinator-side projection
    // concern. In practice the Coordinator's worker-session watchdog
    // requeues tasks by filtering for state="stale", so the helper
    // must accept the writer that legitimately observes stale
    // transitions (today: the host worker bridge's
    // resume-failure observer). This test locks the new contract.
    await withRuntimeFetchStub(201, async (runtimeUrl, captures) => {
      const exitCode = await appendWorkerSessionEventMain([
        "--runtime-url", runtimeUrl,
        "--runtime-token", "token-stale",
        "--project", "proj-s",
        "--external-session-id", "thread-stale-1",
        "--tool", "codex-azure",
        "--task-id", "task-stale-1",
        "--opened-at", "2026-05-10T00:00:00.000Z",
        "--last-used-at", "2026-05-10T00:00:03.000Z",
        "--forwarded-agent", "codex@azure-gpt-5.4",
        "--source", "codex@azure-gpt-5.4",
        "--content", "Worker session marked stale after resume rejected within 5 seconds.",
        "--state", "stale",
      ]);
      expect(exitCode).toBe(0);
      const payload = JSON.parse(captures[0]?.body ?? "{}");
      expect(payload.context.state).toBe("stale");
      expect(payload.context.external_session_id).toBe("thread-stale-1");
      expect(payload.context.tool).toBe("codex-azure");
      expect(payload.context.task_id).toBe("task-stale-1");
      expect(captures[0]?.headers.get("x-datacore-forwarded-agent")).toBe("codex@azure-gpt-5.4");
      // Stale events are NOT closed events — closed_at must remain
      // unset so the Coordinator can distinguish "the worker said it
      // was done" from "the bridge observed it die".
      expect(payload.context.closed_at).toBeUndefined();
    });
  });

  test("rejects invalid --state values", async () => {
    await expect(
      appendWorkerSessionEventMain([
        "--runtime-url", "http://127.0.0.1:1",
        "--runtime-token", "tok",
        "--project", "proj-x",
        "--external-session-id", "thread-x",
        "--tool", "codex-azure",
        "--task-id", "task-x",
        "--opened-at", "2026-05-10T00:00:00.000Z",
        "--last-used-at", "2026-05-10T00:00:00.000Z",
        "--source", "codex@azure-gpt-5.4",
        "--content", "irrelevant",
        "--state", "frozen", // not a valid state value
      ]),
    ).rejects.toThrow('--state must be "active", "closed", or "stale"');
  });

  test("rejects non-object task payload files", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "worker-runtime-invalid-"));
    const payloadPath = join(tempDir, "payload.json");
    writeFileSync(payloadPath, JSON.stringify(["invalid"]));

    await expect(updateTaskFromPayloadFileMain([
      "--payload-file", payloadPath,
      "--task-id", "task-123",
      "--runtime-url", "http://127.0.0.1:1",
      "--runtime-token", "token-123",
    ])).rejects.toThrow("task update payload must be a JSON object");

    expect(readFileSync(payloadPath, "utf8")).toBe('["invalid"]');
    rmSync(tempDir, { force: true, recursive: true });
  });

  test("records a review verdict through the record_review_verdict route", async () => {
    await withRuntimeFetchStub(201, async (runtimeUrl, captures) => {
      const exitCode = await recordReviewVerdictMain([
        "--task-id", "impl-1-review",
        "--project", "proof-project",
        "--source", "reviewer-main",
        "--verdict", "approved",
        "--content", "Reviewed and approved.",
        "--runtime-url", runtimeUrl,
        "--runtime-token", "token-123",
      ], {});

      expect(exitCode).toBe(0);
      expect(captures).toHaveLength(1);
      expect(captures[0]?.method).toBe("POST");
      expect(captures[0]?.pathname).toBe("/api/v1/task-review-verdicts");
      expect(captures[0]?.headers.get("authorization")).toBe("Bearer token-123");
      expect(captures[0]?.headers.get("x-datacore-forwarded-agent")).toBeNull();
      expect(JSON.parse(captures[0]?.body ?? "{}")).toEqual({
        content: "Reviewed and approved.",
        project: "proof-project",
        source: "reviewer-main",
        task_id: "impl-1-review",
        verdict: "approved",
      });
    });
  });

  test("refuses an unknown review verdict before calling the Runtime", async () => {
    await withRuntimeFetchStub(201, async (runtimeUrl, captures) => {
      await expect(recordReviewVerdictMain([
        "--task-id", "impl-1-review",
        "--project", "proof-project",
        "--source", "reviewer-main",
        "--verdict", "looks-good",
        "--content", "Reviewed.",
        "--runtime-url", runtimeUrl,
        "--runtime-token", "token-123",
      ], {})).rejects.toThrow("--verdict must be one of: approved, rework_requested, escalated");
      expect(captures).toHaveLength(0);
    });
  });
});
