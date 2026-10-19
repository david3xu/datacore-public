import { describe, expect, test } from "bun:test";
import {
  RUNTIME_EVENT_SCHEMA_ASSETS,
  RUNTIME_GRAPH_EVENT_TYPES,
  RUNTIME_SUPPORTED_EVENT_TYPES,
} from "@datacore/runtime-contracts/event-schemas";
import { normalizeRuntimeEventPayload } from "@datacore/runtime-contracts/event-normalization";
import { checkRuntimeEventPreconditions } from "@datacore/runtime-contracts/event-preconditions";
import { createSharedSchemaAssets } from "@datacore/runtime-contracts/schema-assets";
import { createSchemaRegistry } from "@datacore/runtime-contracts/schema-validation";

describe("@datacore/runtime-contracts event schemas and validation", () => {
test("exports generated Runtime event schemas and supported types", () => {
    const taskContextSchema = RUNTIME_EVENT_SCHEMA_ASSETS["event-schemas/_task-context.json"];
    expect(taskContextSchema.additionalProperties).toBe(false);
    expect(taskContextSchema.properties).toHaveProperty("metadata");
    expect(taskContextSchema.allOf).toHaveLength(2);
    expect(RUNTIME_SUPPORTED_EVENT_TYPES).toContain("coordination_claimed");
    expect(RUNTIME_SUPPORTED_EVENT_TYPES).toContain("note");
    expect(RUNTIME_GRAPH_EVENT_TYPES).toContain("code_node");
    expect(Object.keys(RUNTIME_EVENT_SCHEMA_ASSETS)).toContain("event-schemas/note.json");
  });
test("normalizes event fields using the Runtime task-event rules", () => {
    expect(normalizeRuntimeEventPayload({
      content: "  Task content  ",
      context: {
        evidence: ["  checked  ", ""],
        metadata: { owner_label: "  keep caller text  " },
        phase: " decision ",
        task_id: " TASK-1 ",
      },
      project: " project ",
      source: " worker ",
      type: " task_start ",
      unused: undefined,
    })).toEqual({
      content: "Task content",
      context: {
        evidence: ["checked", ""],
        metadata: { owner_label: "  keep caller text  " },
        phase: "decision",
        task_id: "TASK-1",
      },
      project: "project",
      source: "worker",
      type: "task_start",
    });
  });
test("shares event-envelope preconditions and preserves their validation order", () => {
    expect(checkRuntimeEventPreconditions({})).toMatchObject({
      ok: false,
      issue: { kind: "missing_type", field: "type" },
    });
    expect(checkRuntimeEventPreconditions({ type: "unknown", project: "p" })).toMatchObject({
      ok: false,
      issue: { kind: "unsupported_type", type: "unknown" },
    });
    expect(checkRuntimeEventPreconditions({ type: "note" })).toMatchObject({
      ok: false,
      issue: { kind: "missing_project", field: "project" },
    });
    expect(checkRuntimeEventPreconditions({
      event_id: "caller-value",
      project: "p",
      type: "note",
    })).toMatchObject({
      ok: false,
      issue: { kind: "server_owned_field", field: "event_id" },
    });
    expect(checkRuntimeEventPreconditions({
      project: "p",
      timestamp: "caller-value",
      type: "note",
    })).toMatchObject({
      ok: false,
      issue: { kind: "server_owned_field", field: "timestamp" },
    });
    expect(checkRuntimeEventPreconditions({ project: "p", type: " note " })).toEqual({
      ok: true,
      type: "note",
    });
  });
test("schema registry resolves shared relative references and returns stable errors", () => {
    const registry = createSchemaRegistry(
      Object.entries(RUNTIME_EVENT_SCHEMA_ASSETS).map(([schemaKey, schema]) => ({
        fallbackId: `contracts/${schemaKey}`,
        schema: schema as Record<string, unknown>,
        schemaKeys: [schemaKey],
      })),
    );

    expect(registry.validateAgainst("event-schemas/note.json", {
      content: "Valid note.",
      project: "runtime-contracts-test",
      source: "test",
      type: "note",
    })).toEqual([]);
    expect(registry.validateAgainst("event-schemas/task_start.json", {
      content: "Start task.",
      context: { task_id: "TASK-1", unsupported: true },
      project: "runtime-contracts-test",
      source: "test",
      type: "task_start",
    }).some((error) => error.path === "/context/unsupported")).toBe(true);
    expect(registry.validateAgainst("event-schemas/note.json", {
      project: "runtime-contracts-test",
      source: "test",
      type: "note",
    })[0]?.path).toBe("/content");
  });
test("shared schema assets include generated event and package-owned platform schemas", () => {
    const registry = createSchemaRegistry(createSharedSchemaAssets());

    expect(registry.has("event-schemas/note.json")).toBe(true);
    expect(registry.has("auth/_auth.json")).toBe(true);
    expect(registry.has("event-schemas/coordination_claimed.json")).toBe(true);
    expect(registry.validateAgainst("event-schemas/task_start.json", {
      content: "Start task.",
      context: { task_id: "TASK-1" },
      project: "runtime-contracts-test",
      source: "test",
      type: "task_start",
    })).toEqual([]);
  });
});
