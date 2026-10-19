import { describe, expect, test } from "bun:test";

import { buildEnvelope } from "../../src/platform/events/envelope.ts";

const base = {
  content: "graph event",
  project: "project-a",
  source: "extractor:typescript-imports",
};

describe("graph event family", () => {
  test("accepts doc_node event envelopes", () => {
    const event = buildEnvelope(
      {
        ...base,
        context: {
          kind: "markdown_document",
          node_id: "doc:README.md",
          path: "README.md",
        },
        type: "doc_node",
      },
      {
        eventId: "11111111-1111-4111-8111-111111111111",
        timestamp: "2026-05-10T10:00:00.000Z",
      },
    );

    expect(event.type).toBe("doc_node");
    expect(event.context?.node_id).toBe("doc:README.md");
  });

  test("accepts doc_edge event envelopes", () => {
    const event = buildEnvelope(
      {
        ...base,
        context: {
          from_node_id: "doc:README.md",
          relation: "links_to",
          to_node_id: "doc:SETUP.md",
        },
        type: "doc_edge",
      },
      {
        eventId: "22222222-2222-4222-8222-222222222222",
        timestamp: "2026-05-10T10:00:00.000Z",
      },
    );

    expect(event.type).toBe("doc_edge");
    expect(event.context?.relation).toBe("links_to");
  });

  test("accepts code_node event envelopes", () => {
    const event = buildEnvelope(
      {
        ...base,
        context: {
          kind: "typescript_symbol",
          node_id: "code:services/runtime/src/features/graphs/service.ts#GraphsService",
          path: "services/runtime/src/features/graphs/service.ts",
          symbol: "GraphsService",
        },
        type: "code_node",
      },
      {
        eventId: "33333333-3333-4333-8333-333333333333",
        timestamp: "2026-05-10T10:00:00.000Z",
      },
    );

    expect(event.type).toBe("code_node");
    expect(event.context?.symbol).toBe("GraphsService");
  });

  test("accepts code_edge event envelopes", () => {
    const event = buildEnvelope(
      {
        ...base,
        context: {
          from_node_id: "code:a",
          relation: "imports",
          to_node_id: "code:b",
        },
        type: "code_edge",
      },
      {
        eventId: "44444444-4444-4444-8444-444444444444",
        timestamp: "2026-05-10T10:00:00.000Z",
      },
    );

    expect(event.type).toBe("code_edge");
    expect(event.context?.relation).toBe("imports");
  });

  test("accepts bridge_edge event envelopes", () => {
    const event = buildEnvelope(
      {
        ...base,
        context: {
          from_node_id: "doc:README.md",
          from_node_kind: "doc",
          relation: "describes",
          to_node_id: "code:GraphsService",
          to_node_kind: "code",
        },
        type: "bridge_edge",
      },
      {
        eventId: "55555555-5555-4555-8555-555555555555",
        timestamp: "2026-05-10T10:00:00.000Z",
      },
    );

    expect(event.type).toBe("bridge_edge");
    expect(event.context?.from_node_kind).toBe("doc");
    expect(event.context?.to_node_kind).toBe("code");
  });
});
