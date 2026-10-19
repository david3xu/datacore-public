import { describe, expect, test } from "bun:test";

import { ConfigurationError } from "../../src/platform/errors/index.ts";
import { GraphsService } from "../../src/features/graphs/service.ts";

describe("GraphsService history", () => {
  test("marks graph history as not truncated when fewer events than the limit are returned", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading graph history");
      },
      async listEvents() {
        return {
          count: 1,
          project: "project-a",
          results: [
            {
              content: "Register bridge edge.",
              context: {
                from_node_id: "doc:file:README.md",
                from_node_kind: "doc",
                relation: "references_code",
                to_node_id: "code:file:src/a.ts",
                to_node_kind: "code",
              },
              eventId: "event-bridge-edge-1",
              project: "project-a",
              source: "extractor:markdown-docs",
              timestamp: "2026-05-10T11:21:40.000Z",
              type: "bridge_edge",
            },
          ],
        };
      },
    });

    const result = await service.getProjectGraphHistory({
      limit: 5,
      project: "project-a",
      type: "bridge_edge",
      until: "2026-05-10T12:00:00.000Z",
    });

    expect(result).toMatchObject({
      count: 1,
      front_door_action: "get_project_graph_history",
      has_more: false,
      history_limit: 5,
      next_offset: null,
      possibly_truncated: false,
      project: "project-a",
      replay_offset: 0,
    });
  });

  test("resolves graph history project from materialized events when source project labels are wildcarded", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading graph history");
      },
      async listEvents() {
        return {
          count: 1,
          project: "*",
          results: [
            {
              content: "Register README doc node.",
              context: { node_id: "doc:file:README.md", path: "README.md" },
              eventId: "01010101-0101-4101-8101-010101010101",
              project: "project-a",
              source: "extractor:markdown-docs",
              timestamp: "2026-05-10T11:01:00.000Z",
              type: "doc_node",
            },
          ],
        };
      },
    });

    const result = await service.getProjectGraphHistory({ limit: 10, offset: 0 });

    expect(result).toMatchObject({
      project: "project-a",
      replay_offset: 0,
    });
  });

  test("rejects negative replay offsets before reading graph history", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while validating graph history offsets");
      },
      async listEvents() {
        throw new Error("listEvents should not be called when graph history offsets are invalid");
      },
    });

    try {
      await service.getProjectGraphHistory({ offset: -1, project: "project-a" });
      throw new Error("Expected invalid graph history offset to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      expect(error).toMatchObject({
        detail: {
          parameter: "offset",
          value: -1,
        },
        message: '"offset" must be an integer greater than or equal to 0.',
        status: 422,
      });
    }
  });

  test("sorts graph history deterministically by timestamp and event id", async () => {
    const service = new GraphsService({
      async appendEvent() {
        throw new Error("appendEvent should not be called while reading graph history");
      },
      async listEvents() {
        return {
          count: 3,
          project: "project-a",
          results: [
            {
              content: "Later history event.",
              context: { node_id: "doc:file:LATER.md", path: "LATER.md" },
              eventId: "33333333-3333-4333-8333-333333333333",
              project: "project-a",
              source: "extractor:markdown-docs",
              timestamp: "2026-05-10T11:03:00.000Z",
              type: "doc_node",
            },
            {
              content: "Earlier history event with later event id.",
              context: { node_id: "doc:file:README.md", path: "README.md" },
              eventId: "22222222-2222-4222-8222-222222222222",
              project: "project-a",
              source: "extractor:markdown-docs",
              timestamp: "2026-05-10T11:01:00.000Z",
              type: "doc_node",
            },
            {
              content: "Earlier history event with earlier event id.",
              context: { node_id: "doc:file:SETUP.md", path: "SETUP.md" },
              eventId: "11111111-1111-4111-8111-111111111111",
              project: "project-a",
              source: "extractor:markdown-docs",
              timestamp: "2026-05-10T11:01:00.000Z",
              type: "doc_node",
            },
          ],
        };
      },
    });

    const result = await service.getProjectGraphHistory({
      limit: 10,
      offset: 1,
      project: "project-a",
      type: "doc_node",
    });

    expect(result).toMatchObject({
      has_more: false,
      next_offset: null,
      replay_offset: 1,
    });
    expect(result.events).toEqual([
      expect.objectContaining({ event_id: "11111111-1111-4111-8111-111111111111", timestamp: "2026-05-10T11:01:00.000Z" }),
      expect.objectContaining({ event_id: "22222222-2222-4222-8222-222222222222", timestamp: "2026-05-10T11:01:00.000Z" }),
      expect.objectContaining({ event_id: "33333333-3333-4333-8333-333333333333", timestamp: "2026-05-10T11:03:00.000Z" }),
    ]);
  });
});
