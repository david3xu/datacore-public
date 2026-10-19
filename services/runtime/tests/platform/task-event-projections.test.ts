import { describe, expect, test } from "bun:test";

import type { StoredEvent } from "../../src/platform/events/envelope.ts";
import { latestNonEmptyTaskContextString } from "./task-event-projections.ts";

function event(context: StoredEvent["context"]): StoredEvent {
  return {
    content: "",
    context,
    eventId: "test-event",
    project: "test-project",
    source: "test-agent",
    timestamp: "2026-10-04T00:00:00.000Z",
    type: "task_update",
  };
}

describe("task-event projections", () => {
  test("reads the latest nonempty string without trimming its value", () => {
    expect(
      latestNonEmptyTaskContextString(
        [
          event({ assigned_to: "previous-agent" }),
          event({ assigned_to: "   " }),
          event({ assigned_to: " latest-agent " }),
        ],
        "assigned_to",
      ),
    ).toBe(" latest-agent ");
  });

  test("returns undefined when no nonempty string value exists", () => {
    expect(
      latestNonEmptyTaskContextString(
        [event({ task_type: "" }), event({ task_type: null }), event({})],
        "task_type",
      ),
    ).toBeUndefined();
  });
});
