import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Pool } from "pg";

import { bridgeLegacyToolCall } from "../../src/admin/migration/legacy-bridge.ts";
import { createRuntimeContext, type RuntimeContext } from "../../src/app/runtime.ts";
import { loadConfig } from "../../src/platform/config/index.ts";

const databaseUrl = process.env.DATACORE_TEST_DATABASE_URL ?? "";
const project = "legacy-bridge-proof";

const runtimeEnv = {
  DATACORE_DATABASE_URL: databaseUrl,
  DATACORE_ENCRYPTION_KEY: "legacy-bridge-encryption-key",
  DATACORE_HTTP_API_KEY: "legacy-bridge-http-key",
  DATACORE_SEARCH_BACKEND: "postgres",
  DATACORE_STORAGE_BACKEND: "postgres",
} satisfies NodeJS.ProcessEnv;

describe("legacy compatibility bridge (requires DATACORE_TEST_DATABASE_URL)", () => {
  let runtime: RuntimeContext | undefined;
  let pool: Pool | undefined;

  beforeAll(async () => {
    if (!databaseUrl) {
      throw new Error(
        "DATACORE_TEST_DATABASE_URL is required for legacy bridge integration coverage.",
      );
    }

    pool = new Pool({ connectionString: databaseUrl });
    runtime = await createRuntimeContext(loadConfig(runtimeEnv));
  });

  afterAll(async () => {
    if (pool) {
      await pool.query("DELETE FROM projected_facts WHERE project = $1", [project]);
      await pool.query("SET datacore.allow_event_mutation = 'on'");
      await pool.query("DELETE FROM events WHERE project = $1", [project]);
      await pool.query("RESET datacore.allow_event_mutation");
    }
    await runtime?.shutdown();
    await pool?.end();
  });

  test("maps representative legacy office calls onto the narrower runtime surface", async () => {
    const marker = `legacy bridge marker ${Date.now()}`;

    const workflow = [
      {
        expectedRuntimeTool: "log_event",
        expectedTranslation: "passthrough",
        tool: "log_event",
        arguments: {
          agent_id: "claude-code",
          content: marker,
          context: {
            channel: "legacy-office",
            project,
          },
          type: "note",
        },
      },
      {
        expectedRuntimeTool: "start_task",
        expectedTranslation: "mapped",
        tool: "start_task",
        arguments: {
          agent_id: "claude-code",
          project,
          summary: "Mirror legacy helper writes into runtime",
          task_id: "DCR-DF4",
        },
      },
      {
        expectedRuntimeTool: "update_task",
        expectedTranslation: "mapped",
        tool: "update_task",
        arguments: {
          agent_id: "claude-code",
          progress: "Bridge translator implemented and wired.",
          project,
          task_id: "DCR-DF4",
        },
      },
      {
        expectedRuntimeTool: "log_event",
        expectedTranslation: "mapped",
        tool: "save_decision",
        arguments: {
          agent_id: "claude-code",
          project,
          rationale: "DF4 keeps helper compatibility in the migration/admin layer instead of widening the runtime contract.",
          summary: "Keep the runtime surface narrow during dogfooding migration",
          task_id: "DCR-DF4",
        },
      },
      {
        expectedRuntimeTool: "log_event",
        expectedTranslation: "mapped",
        tool: "save_lesson",
        arguments: {
          agent_id: "claude-code",
          lesson: "Bridge the culled helpers; do not reopen them as product MCP tools.",
          project,
          task_id: "DCR-DF4",
        },
      },
      {
        expectedRuntimeTool: "log_event",
        expectedTranslation: "mapped",
        tool: "ask_team",
        arguments: {
          agent_id: "claude-code",
          directed_to: "claude-desktop",
          project,
          question: "Can you watch the first bridge soak once this lands?",
          task_id: "DCR-DF4",
          thread_id: "q-DCR-DF4-bridge-001",
        },
      },
      {
        expectedRuntimeTool: "update_task",
        expectedTranslation: "mapped",
        tool: "complete_task",
        arguments: {
          agent_id: "claude-code",
          proof: "Legacy bridge integration proof is green.",
          project,
          task_id: "DCR-DF4",
        },
      },
    ];

    for (const call of workflow) {
      const result = await bridgeLegacyToolCall(runtime, call);
      expect(result.status).toBe("ok");
      if (result.status !== "ok") {
        continue;
      }
      expect(result.runtime_tool).toBe(call.expectedRuntimeTool);
      expect(result.translation).toBe(call.expectedTranslation);
    }

    const searchResult = await bridgeLegacyToolCall(runtime, {
      arguments: {
        max_results: 10,
        project,
        query: marker,
      },
      tool: "search",
    });
    expect(searchResult.status).toBe("ok");
    if (searchResult.status === "ok") {
      const payload = searchResult.result as {
        readonly count: number;
        readonly results: Array<{ readonly content: string }>;
      };
      expect(payload.count).toBeGreaterThan(0);
      expect(payload.results.some((event) => event.content === marker)).toBe(true);
    }

    const factsResult = await bridgeLegacyToolCall(runtime, {
      arguments: {
        entity_type: "decision",
        project,
      },
      tool: "get_facts",
    });
    expect(factsResult.status).toBe("ok");
    if (factsResult.status === "ok") {
      const payload = factsResult.result as {
        readonly count: number;
        readonly results: Array<{ readonly summary: string; readonly type: string }>;
      };
      expect(payload.count).toBeGreaterThan(0);
      expect(
        payload.results.some(
          (fact) =>
            fact.type === "decision" &&
            fact.summary.includes("Keep the runtime surface narrow"),
        ),
      ).toBe(true);
    }

    const questionsResult = await bridgeLegacyToolCall(runtime, {
      arguments: {
        directed_to: "claude-desktop",
        project,
        status: "open",
      },
      tool: "get_questions",
    });
    expect(questionsResult.status).toBe("ok");
    if (questionsResult.status === "ok") {
      const payload = questionsResult.result as {
        readonly count: number;
        readonly questions: Array<{ readonly directedTo?: string; readonly threadId: string }>;
      };
      expect(payload.count).toBe(1);
      expect(payload.questions[0]?.directedTo).toBe("claude-desktop");
      expect(payload.questions[0]?.threadId).toBe("q-DCR-DF4-bridge-001");
    }

    const tasksResult = await bridgeLegacyToolCall(runtime, {
      arguments: {
        project,
        status: "all",
        task_id: "DCR-DF4",
      },
      tool: "get_tasks",
    });
    expect(tasksResult.status).toBe("ok");
    if (tasksResult.status === "ok") {
      const payload = tasksResult.result as {
        readonly count: number;
        readonly tasks: Array<{
          readonly assignedTo?: string;
          readonly status: string;
          readonly summary: string;
        }>;
      };
      expect(payload.count).toBe(1);
      expect(payload.tasks[0]?.status).toBe("completed");
      expect(payload.tasks[0]?.assignedTo).toBe("claude-code");
      expect(payload.tasks[0]?.summary).toBe("Mirror legacy helper writes into runtime");
    }

    const unsupported = await bridgeLegacyToolCall(runtime, {
      arguments: {
        query: "how do agents coordinate tasks",
      },
      tool: "deep_search",
    });
    expect(unsupported.status).toBe("unsupported");
    if (unsupported.status === "unsupported") {
      expect(unsupported.reason).toContain("legacy primary");
    }

    const decisionEvents = await runtime.memoryService.listEvents({
      limit: 10,
      project,
      source: "claude-code",
      type: "decision",
    });
    expect(decisionEvents.count).toBe(1);
    expect(decisionEvents.results[0]?.content).toBe(
      "Keep the runtime surface narrow during dogfooding migration",
    );
    expect(decisionEvents.results[0]?.context?.rationale).toBe(
      "DF4 keeps helper compatibility in the migration/admin layer instead of widening the runtime contract.",
    );
    expect(decisionEvents.results[0]?.context?.legacy_tool).toBe("save_decision");

    const lessonEvents = await runtime.memoryService.listEvents({
      limit: 10,
      project,
      source: "claude-code",
      type: "lesson",
    });
    expect(lessonEvents.count).toBe(1);
    expect(lessonEvents.results[0]?.context?.legacy_tool).toBe("save_lesson");
  });
});
