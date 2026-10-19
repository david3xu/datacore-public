// Runtime's GET /events responds {count, events, project}. task-events.ts read
// `.results` -- the storage layer's internal shape, which never reaches the
// wire -- so listTaskScopedEvents returned [] on every call against a real
// Runtime. files_touched, one of the arrays the structured handoff exists to
// carry, was therefore permanently empty, and because the caller is fail-soft
// it degraded with no error and no log.
//
// A reviewer identified this on 2026-08-26 and it was still unfixed today. It
// survived because the tests around it fed invented payloads. The body below is
// the real handler shape.

import { afterEach, describe, expect, test } from "bun:test";

import { listTaskScopedEvents } from "../src/task-events.ts";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

/** Exactly what services/runtime/src/features/memory/handlers.ts returns. */
function runtimeEventsBody(records: readonly Record<string, unknown>[]) {
  return JSON.stringify({ count: records.length, events: records, project: "p" });
}

function stubFetch(body: string): void {
  globalThis.fetch = (async () => new Response(body, { status: 200 })) as unknown as typeof fetch;
}

async function read() {
  return await listTaskScopedEvents({
    project: "p",
    runtimeToken: "t",
    runtimeUrl: "http://127.0.0.1:43123",
    taskId: "t1",
    timeoutSeconds: 5,
    types: ["code_node"],
  });
}

describe("listTaskScopedEvents reads the shape Runtime actually returns", () => {
  test("parses the real {count, events, project} response body", async () => {
    stubFetch(runtimeEventsBody([
      { event_id: "e1", type: "code_node", content: "touched", context: { path: "src/a.ts", task_id: "t1" } },
    ]));
    const events = await read();
    expect(events).toHaveLength(1);
    expect(events[0]?.event_id).toBe("e1");
  });

  test("still accepts a {results} body so stubs and older payloads keep working", async () => {
    stubFetch(JSON.stringify({
      results: [{ event_id: "e2", type: "code_node", content: "touched", context: { path: "src/b.ts", task_id: "t1" } }],
    }));
    const events = await read();
    expect(events).toHaveLength(1);
    expect(events[0]?.event_id).toBe("e2");
  });

  test("drops events belonging to a different task", async () => {
    stubFetch(runtimeEventsBody([
      { event_id: "e3", type: "code_node", content: "touched", context: { path: "src/c.ts", task_id: "other" } },
    ]));
    expect(await read()).toEqual([]);
  });

  test("returns empty for a body carrying neither key", async () => {
    stubFetch(JSON.stringify({ count: 0, project: "p" }));
    expect(await read()).toEqual([]);
  });
});
