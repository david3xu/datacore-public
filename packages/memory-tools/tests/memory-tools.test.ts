import { describe, expect, test } from "bun:test";
import { buildEvent } from "../src/capture/event.ts";
import { buildBriefingEvent, filterEvents } from "../src/compression/briefing.ts";
import { stableContentHash } from "../src/shared/stable-json.ts";
import {
  createRuntimeGraphWriter,
  writeGraphEventDraftsToRuntime,
} from "../src/index.ts";

describe("@datacore/memory-tools", () => {
  test("builds safe observation events", () => {
    const event = buildEvent({ content: "Remember this", source: "tester" }, {
      runtime_url: "http://127.0.0.1:43123",
      timeout: 3,
    });

    expect(event).toMatchObject({ source: "tester", type: "conversation", content: "Remember this" });
    expect((event.context as Record<string, unknown>).memory_kind).toBe("observation");
  });

  test("re-exports graph writeback helpers from the package root", () => {
    expect(typeof createRuntimeGraphWriter).toBe("function");
    expect(typeof writeGraphEventDraftsToRuntime).toBe("function");
  });

  test("filters source events and builds deterministic briefing", () => {
    const events = [{
      content: "Observation",
      context: { origin_session_id: "s1", task_id: "t1" },
      event_id: "e1",
      source: "tester",
      timestamp: "2026-05-02T00:00:00.000Z",
      type: "note",
    }];
    const filtered = filterEvents(events, { origin_session_id: "s1" });
    const briefing = buildBriefingEvent(filtered, {
      runtime_url: "http://127.0.0.1:43123",
      timeout: 5,
      limit: 20,
      output_source: "memory-compression-worker",
      redaction_state: "redacted",
    });

    expect(briefing.type).toBe("session_briefing");
    expect((briefing.context as Record<string, unknown>).summary_of_event_ids).toEqual(["e1"]);
    expect(stableContentHash({ a: 1 })).toStartWith("sha256:");
  });
});
