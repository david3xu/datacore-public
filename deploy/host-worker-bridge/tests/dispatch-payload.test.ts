import { afterEach, describe, expect, test } from "bun:test";
import { createBridgeTestFixtures } from "./bridge-test-fixtures";

const bridgeFixtures = createBridgeTestFixtures();
afterEach(bridgeFixtures.cleanup);
const { dispatch } = bridgeFixtures;

describe("host-worker-bridge payload validation", () => {
  test("rejects missing, near-match and wrong-length bridge tokens", async () => {
    const payload = {
      agent_id: "unknown@worker",
      task_id: "t-1",
      project: "demo",
      summary: "do work",
    };

    for (const authorization of [null, "Bearer test-t0ken", "Bearer longer-token"]) {
      const response = await dispatch(payload, authorization);
      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toEqual({ error: "unauthorized" });
    }
  });

  test("non-object JSON body returns 400 invalid_json", async () => {
    const response = await dispatch(["not-an-object"]);
    expect(response.status).toBe(400);
    const payload = await response.json() as { error?: string };
    expect(payload.error?.startsWith("invalid_json:")).toBe(true);
  });

  test("invalid session_dispatch_mode returns 400", async () => {
    const response = await dispatch({
      agent_id: "codex@gpt-5",
      task_id: "t-1",
      project: "demo",
      summary: "do work",
      session_dispatch_mode: "invalid",
    });
    expect(response.status).toBe(400);
  });

  test("invalid session_scope returns 400", async () => {
    // session_scope must be one of "task" | "feature" | "project".
    // Anything else gets rejected at parse time with HTTP 400 — this
    // protects the dispatch path from silently dropping a misspelled
    // scope and falling back to the family default.
    const response = await dispatch({
      agent_id: "codex@gpt-5",
      task_id: "t-1",
      project: "demo",
      summary: "do work",
      session_scope: "global",
    });
    expect(response.status).toBe(400);
    const payload = await response.json() as { error?: string };
    expect(payload.error).toContain("session_scope");
  });

  test("invalid task_complexity returns 400", async () => {
    // task_complexity must be one of "routine" | "complex". A
    // misspelled value (e.g., "easy", "hard") gets rejected at
    // parse time rather than silently defaulting and surprising
    // the caller with the wrong tier of model.
    const response = await dispatch({
      agent_id: "codex-worker@gpt-6-luna",
      task_id: "t-1",
      project: "demo",
      summary: "do work",
      task_complexity: "easy",
    });
    expect(response.status).toBe(400);
    const payload = await response.json() as { error?: string };
    expect(payload.error).toContain("task_complexity");
  });

  test("numeric required fields return 400", async () => {
    for (const field of ["task_id", "project", "agent_id", "summary"] as const) {
      const payload: Record<string, unknown> = {
        agent_id: "codex@gpt-5",
        task_id: "t-1",
        project: "demo",
        summary: "do work",
      };
      payload[field] = 123;
      const response = await dispatch(payload);
      expect(response.status).toBe(400);
    }
  });

  test("empty required fields return 400", async () => {
    for (const field of ["task_id", "project", "agent_id", "summary"] as const) {
      const payload: Record<string, unknown> = {
        agent_id: "codex@gpt-5",
        task_id: "t-1",
        project: "demo",
        summary: "do work",
      };
      payload[field] = "   ";
      const response = await dispatch(payload);
      expect(response.status).toBe(400);
    }
  });

  test("valid payload returns 202", async () => {
    const response = await dispatch({
      agent_id: "unknown@worker",
      task_id: "t-1",
      project: "demo",
      summary: "do work",
    });
    expect(response.status).toBe(202);
  });
});
