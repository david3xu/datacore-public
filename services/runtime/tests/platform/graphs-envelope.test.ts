import { describe, expect, test } from "bun:test";

import { ConfigurationError } from "../../src/platform/errors/index.ts";
import { buildEnvelope } from "../../src/platform/events/envelope.ts";

describe("graph envelope first slice", () => {
  test("accepts project_register as a supported event type without caller-owned envelope fields", () => {
    const event = buildEnvelope(
      {
        content: "Register project envelope for graph foundation.",
        context: {
          project_label: "Project A",
          summary: "Graph foundation B3.1 first slice",
        },
        project: "project-a",
        source: "human:claude-desktop",
        type: "project_register",
      },
      {
        eventId: "11111111-1111-4111-8111-111111111111",
        timestamp: "2026-05-10T09:10:00.000Z",
      },
    );

    expect(event).toEqual({
      content: "Register project envelope for graph foundation.",
      context: {
        project_label: "Project A",
        summary: "Graph foundation B3.1 first slice",
      },
      eventId: "11111111-1111-4111-8111-111111111111",
      project: "project-a",
      source: "human:claude-desktop",
      timestamp: "2026-05-10T09:10:00.000Z",
      type: "project_register",
    });
  });

  test("rejects caller-provided server-owned envelope fields for graph events", () => {
    expect(() =>
      buildEnvelope(
        {
          content: "Register project envelope for graph foundation.",
          event_id: "11111111-1111-4111-8111-111111111111",
          project: "project-a",
          source: "human:claude-desktop",
          type: "project_register",
        },
      )).toThrow(ConfigurationError);
  });
});
