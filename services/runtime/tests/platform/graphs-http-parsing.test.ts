import { describe, expect, test } from "bun:test";

import { ConfigurationError } from "../../src/platform/errors/index.ts";
import {
  readAppendGraphEventIdempotentRequest,
  readAppendGraphEventRequest,
  readProjectGraphGapsRequest,
  readProjectGraphHistoryRequest,
  readProjectGraphNeighborhoodRequest,
  readProjectGraphSnapshotRequest,
  readRegisterProjectGraphRequest,
} from "../../src/features/graphs/http-parsing.ts";

describe("graph HTTP parsing", () => {
  test("parses project-register HTTP payloads", async () => {
    const result = await readRegisterProjectGraphRequest(
      new Request("http://localhost/api/v1/graph/projects/register", {
        body: JSON.stringify({
          content: "Register project.",
          context: { label: "Graph project" },
          project: "project-a",
          source: "human:claude-desktop",
        }),
        method: "POST",
      }),
    );

    expect(result).toEqual({
      content: "Register project.",
      context: { label: "Graph project" },
      project: "project-a",
      source: "human:claude-desktop",
    });
  });

  test("requires project for idempotent graph append HTTP payloads", async () => {
    try {
      await readAppendGraphEventIdempotentRequest(
        new Request("http://localhost/api/v1/graph/events/idempotent", {
          body: JSON.stringify({
            content: "Register node.",
            context: { node_id: "doc:file:README.md" },
            source: "extractor:markdown-docs",
            type: "doc_node",
          }),
          method: "POST",
        }),
      );
      throw new Error("Expected idempotent graph append without project to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      expect(error).toMatchObject({
        message: '"project" is required for idempotent graph append.',
        status: 422,
      });
    }
  });

  test("requires context object for graph append HTTP payloads", async () => {
    try {
      await readAppendGraphEventRequest(
        new Request("http://localhost/api/v1/graph/events", {
          body: JSON.stringify({
            content: "Register node.",
            context: "not-an-object",
            project: "project-a",
            source: "extractor:markdown-docs",
            type: "doc_node",
          }),
          method: "POST",
        }),
      );
      throw new Error("Expected graph append with invalid context to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      expect(error).toMatchObject({
        message: '"context" must be a JSON object.',
        status: 422,
      });
    }
  });

  test("parses graph history HTTP query parameters", () => {
    const result = readProjectGraphHistoryRequest(
      new Request("http://localhost/api/v1/graph/history?project=project-a&limit=10&offset=2&since=2026-05-10T00:00:00.000Z&type=doc_node&source=extractor%3Amarkdown-docs"),
    );

    expect(result).toEqual({
      limit: 10,
      offset: 2,
      project: "project-a",
      since: "2026-05-10T00:00:00.000Z",
      source: "extractor:markdown-docs",
      type: "doc_node",
      until: undefined,
    });
  });

  test("rejects invalid graph history offsets in HTTP queries", () => {
    try {
      readProjectGraphHistoryRequest(
        new Request("http://localhost/api/v1/graph/history?offset=-1"),
      );
      throw new Error("Expected invalid graph history offset to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      expect(error).toMatchObject({
        message: '"offset" must be an integer.',
        status: 422,
      });
    }
  });

  test("requires node_id for graph neighborhood HTTP queries", () => {
    try {
      readProjectGraphNeighborhoodRequest(
        new Request("http://localhost/api/v1/graph/neighborhood?project=project-a"),
      );
      throw new Error("Expected neighborhood query without node_id to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      expect(error).toMatchObject({
        message: '"node_id" query parameter is required.',
        status: 422,
      });
    }
  });

  test("parses graph gaps and snapshot HTTP query parameters", () => {
    const gaps = readProjectGraphGapsRequest(
      new Request("http://localhost/api/v1/graph/gaps?project=project-a&limit=5&source=extractor%3Amarkdown-docs"),
    );
    const snapshot = readProjectGraphSnapshotRequest(
      new Request("http://localhost/api/v1/graph/snapshot?project=project-a"),
    );

    expect(gaps).toEqual({
      limit: 5,
      project: "project-a",
      since: undefined,
      source: "extractor:markdown-docs",
      until: undefined,
    });
    expect(snapshot).toEqual({
      project: "project-a",
    });
  });
});
