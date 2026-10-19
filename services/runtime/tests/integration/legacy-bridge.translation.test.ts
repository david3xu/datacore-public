import { describe, expect, test } from "bun:test";

import { bridgeLegacyToolCall } from "../../src/admin/migration/legacy-bridge.ts";

function createDependencies() {
  const payloads: Record<string, unknown>[] = [];

  return {
    dependencies: {
      contextService: {
        assembleWarmStart: async () => {
          throw new Error("unexpected assembleWarmStart call");
        },
      },
      factsService: {
        listFacts: async () => {
          throw new Error("unexpected listFacts call");
        },
      },
      memoryService: {
        appendEvent: async (payload: Record<string, unknown>) => {
          payloads.push(payload);
          return {
            content: String(payload.content ?? ""),
            context:
              payload.context && typeof payload.context === "object"
                ? (payload.context as Record<string, unknown>)
                : undefined,
            eventId: "captured-event",
            project: String(payload.project ?? "datacore"),
            source: String(payload.source ?? "codex"),
            timestamp: "2026-05-02T00:00:00.000Z",
            type: String(payload.type ?? "note"),
          };
        },
        searchEvents: async () => {
          throw new Error("unexpected searchEvents call");
        },
      },
      questionsService: {
        listQuestions: async () => {
          throw new Error("unexpected listQuestions call");
        },
      },
      tasksService: {
        listTasks: async () => {
          throw new Error("unexpected listTasks call");
        },
        startTask: async () => {
          throw new Error("unexpected startTask call");
        },
        updateTask: async () => {
          throw new Error("unexpected updateTask call");
        },
      },
    },
    payloads,
  };
}

describe("legacy bridge translation", () => {
  test("sanitizes passthrough note context to the published memory profile", async () => {
    const { dependencies, payloads } = createDependencies();

    const result = await bridgeLegacyToolCall(dependencies, {
      arguments: {
        agent_id: "claude-code",
        content: "bridge marker",
        context: {
          channel: "legacy-office",
          project: "legacy-proof",
          tags: ["migration"],
          task_id: "DCR-DF4",
        },
        type: "note",
      },
      tool: "log_event",
    });

    expect(result.status).toBe("ok");
    expect(payloads).toHaveLength(1);
    expect(payloads[0]).toMatchObject({
      content: "bridge marker",
      context: {
        tags: ["migration"],
        task_id: "DCR-DF4",
      },
      project: "legacy-proof",
      source: "claude-code",
      type: "note",
    });
    expect((payloads[0]?.context as Record<string, unknown>)?.channel).toBeUndefined();
    expect((payloads[0]?.context as Record<string, unknown>)?.project).toBeUndefined();
  });

  test("preserves mapped decision compatibility metadata while dropping stray fields", async () => {
    const { dependencies, payloads } = createDependencies();

    const result = await bridgeLegacyToolCall(dependencies, {
      arguments: {
        agent_id: "claude-code",
        context: {
          channel: "legacy-office",
          task_id: "DCR-DF4",
        },
        project: "legacy-proof",
        rationale: "Compatibility belongs in the migration layer instead of widening Runtime.",
        summary: "Keep the runtime surface narrow during dogfooding migration",
      },
      tool: "save_decision",
    });

    expect(result.status).toBe("ok");
    expect(payloads).toHaveLength(1);
    expect(payloads[0]).toMatchObject({
      content: "Keep the runtime surface narrow during dogfooding migration",
      context: {
        legacy_tool: "save_decision",
        rationale: "Compatibility belongs in the migration layer instead of widening Runtime.",
        task_id: "DCR-DF4",
      },
      project: "legacy-proof",
      source: "claude-code",
      type: "decision",
    });
    expect((payloads[0]?.context as Record<string, unknown>)?.channel).toBeUndefined();
  });
});
