import { afterEach, describe, expect, test } from "bun:test";

import { appendCoordinationOutcomeEvent } from "../src/coordination-dispatch.ts";
import { readWorkerTaskDispatchState } from "../src/task-status.ts";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

describe("appendCoordinationOutcomeEvent", () => {
  test("redacts credentials before persisting outcome content and context", async () => {
    let payload: Record<string, unknown> | undefined;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      payload = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response("{}", { status: 201 });
    }) as unknown as typeof fetch;

    await appendCoordinationOutcomeEvent({
      content: "Worker failed with runtime-secret and Bearer cli-secret",
      context: {
        failure_detail: "runtime-secret",
        metadata: { worker_final_message: "Bearer cli-secret" },
      },
      project: "test-project",
      runtimeToken: "runtime-secret",
      runtimeUrl: "http://127.0.0.1:43123",
      source: "bridge-test",
      type: "coordination_failed",
    });

    expect(payload?.content).toBe("Worker failed with <REDACTED-secret> and Bearer <REDACTED-secret>");
    expect(payload?.context).toEqual({
      failure_detail: "<REDACTED-secret>",
      metadata: { worker_final_message: "Bearer <REDACTED-secret>" },
    });
  });
});

describe("readWorkerTaskDispatchState", () => {
  test("reads status and the active lease from Runtime", async () => {
    let requestedUrl = "";
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      requestedUrl = String(input);
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer runtime-secret");
      return new Response(JSON.stringify({
        lease: {
          lease_id: "lease-1",
          project: "test-project",
          released_at: null,
          task_id: "task-1",
        },
        project: "test-project",
        status: "assigned",
        task_id: "task-1",
      }), { status: 200 });
    }) as typeof fetch;

    await expect(readWorkerTaskDispatchState("test-project", "task-1", {
      runtimeToken: "runtime-secret",
      runtimeUrl: "http://127.0.0.1:43123",
    })).resolves.toEqual({
      leaseId: "lease-1",
      project: "test-project",
      status: "assigned",
      taskId: "task-1",
    });
    expect(new URL(requestedUrl).searchParams.get("project")).toBe("test-project");
    expect(new URL(requestedUrl).searchParams.get("task_id")).toBe("task-1");
  });

  test("returns undefined when Runtime gives a mismatched task identity", async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({
      lease: null,
      project: "other-project",
      status: "failed",
      task_id: "task-1",
    }), { status: 200 })) as unknown as typeof fetch;

    await expect(readWorkerTaskDispatchState("test-project", "task-1", {
      runtimeToken: "runtime-secret",
      runtimeUrl: "http://127.0.0.1:43123",
    })).resolves.toBeUndefined();
  });
});
