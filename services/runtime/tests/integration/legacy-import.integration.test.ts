import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Pool } from "pg";

import { importLegacySnapshot } from "../../src/admin/migration/legacy-import.ts";
import { createRuntimeContext, type RuntimeContext } from "../../src/app/runtime.ts";
import { loadConfig } from "../../src/platform/config/index.ts";

const databaseUrl = process.env.DATACORE_TEST_DATABASE_URL ?? "";
const workspace = mkdtempSync(join(tmpdir(), "datacore-legacy-import-"));
const snapshotPath = join(workspace, "legacy-snapshot.jsonl");
const defaultProject = "datacore";

const runtimeEnv = {
  DATACORE_DATABASE_URL: databaseUrl,
  DATACORE_ENCRYPTION_KEY: "legacy-import-encryption-key",
  DATACORE_HTTP_API_KEY: "legacy-import-http-key",
  DATACORE_SEARCH_BACKEND: "postgres",
  DATACORE_STORAGE_BACKEND: "postgres",
} satisfies NodeJS.ProcessEnv;

describe("legacy snapshot import primitive (requires DATACORE_TEST_DATABASE_URL)", () => {
  let runtime: RuntimeContext | undefined;
  let pool: Pool | undefined;

  beforeAll(async () => {
    if (!databaseUrl) {
      throw new Error(
        "DATACORE_TEST_DATABASE_URL is required for legacy import integration coverage.",
      );
    }

    pool = new Pool({ connectionString: databaseUrl });
    runtime = await createRuntimeContext(loadConfig(runtimeEnv));

    writeFileSync(
      snapshotPath,
      [
        JSON.stringify({
          _event_id: "11111111-1111-4111-8111-111111111111",
          _source: "claude.ai",
          _timestamp: "2026-04-01T00:00:00.000Z",
          content: "Conversation about the migration cutover plan.",
          context: {
            tags: ["migration", "office"],
          },
          source: "claude.ai",
          type: "conversation",
        }),
        JSON.stringify({
          _event_id: "22222222-2222-4222-8222-222222222222",
          _source: "claude.ai",
          _timestamp: "2026-04-01T00:01:00.000Z",
          content: "Action item: move shared office history into the runtime.",
          context: {
            tags: ["migration"],
          },
          source: "claude.ai",
          type: "action",
        }),
        JSON.stringify({
          _event_id: "33333333-3333-4333-8333-333333333333",
          _source: "openclaw",
          _timestamp: "2026-04-01T00:02:00.000Z",
          content: "R15 — Make Datacore the single source of truth.",
          context: {
            assigned_to: "claude-desktop",
            status: "created",
            task_id: "R15",
          },
          source: "openclaw",
          type: "task_created",
        }),
        JSON.stringify({
          _event_id: "44444444-4444-4444-8444-444444444444",
          _source: "openclaw",
          _timestamp: "2026-04-01T00:03:00.000Z",
          content: "R15 assigned to codex for implementation.",
          context: {
            assigned_to: "codex",
            status: "assigned",
            task_id: "R15",
          },
          source: "openclaw",
          type: "task_assigned",
        }),
        JSON.stringify({
          _event_id: "55555555-5555-4555-8555-555555555555",
          _source: "claude.ai",
          _timestamp: "2026-04-01T00:04:00.000Z",
          content: "R15 REVIEW — FAIL. Sent back for rework after scope drift.",
          context: {
            reviewer: "claude.ai",
            task_id: "R15",
            verdict: "fail",
          },
          source: "claude.ai",
          type: "task_reviewed",
        }),
        JSON.stringify({
          _event_id: "66666666-6666-4666-8666-666666666666",
          _source: "claude.ai",
          _timestamp: "2026-04-01T00:05:00.000Z",
          content: "Use the runtime import path before read cutover.",
          context: {
            tags: ["migration", "decision"],
          },
          source: "claude.ai",
          type: "decision",
        }),
        JSON.stringify({
          _event_id: "77777777-7777-4777-8777-777777777777",
          _source: "claude.ai",
          _timestamp: "2026-04-01T00:06:00.000Z",
          content: "Should MB-T12 be carried into memobridge during import?",
          context: {
            directed_to: "codex",
            task_id: "MB-T12",
            thread_id: "q-MB-T12-001",
          },
          source: "claude.ai",
          type: "question",
        }),
        JSON.stringify({
          _event_id: "88888888-8888-4888-8888-888888888888",
          _source: "codex-session",
          _timestamp: "2026-04-01T00:07:00.000Z",
          content: "Yes. Keep it under memobridge and preserve task lineage.",
          context: {
            answered_by: "codex-session",
            thread_id: "q-MB-T12-001",
          },
          source: "codex-session",
          type: "answer",
        }),
        JSON.stringify({
          _event_id: "99999999-9999-4999-8999-999999999999",
          _source: "claude.ai",
          _timestamp: "2026-04-01T00:08:00.000Z",
          content: "MB-T12 COMPLETED — carry the imported history into memobridge.",
          context: {
            status: "completed",
            task_id: "MB-T12",
          },
          source: "claude.ai",
          type: "task_completed",
        }),
        JSON.stringify({
          _event_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          _source: "claude.ai",
          _timestamp: "2026-04-01T00:09:00.000Z",
          content: "Session resumed with import findings for the Syntion migration.",
          context: {
            project: "syntion-business-platform",
          },
          source: "claude.ai",
          type: "session_briefing",
        }),
        "{bad json",
        JSON.stringify({
          _event_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          _source: "openclaw",
          _timestamp: "2026-04-01T00:10:00.000Z",
          content: "Broken task row with no task id should quarantine.",
          context: {},
          source: "openclaw",
          type: "task_assigned",
        }),
        "",
      ].join("\n"),
      "utf8",
    );
  });

  afterAll(async () => {
    if (pool) {
      await pool.query("DELETE FROM projected_facts WHERE project = ANY($1::text[])", [
        ["datacore", "memobridge", "openclaw", "syntion-business-platform"],
      ]);
      await pool.query("SET datacore.allow_event_mutation = 'on'");
      await pool.query("DELETE FROM events WHERE project = ANY($1::text[])", [
        ["datacore", "memobridge", "openclaw", "syntion-business-platform"],
      ]);
      await pool.query("RESET datacore.allow_event_mutation");
    }
    await runtime?.shutdown();
    await pool?.end();
    rmSync(workspace, { force: true, recursive: true });
  });

  test("imports a legacy snapshot idempotently and preserves query/projection semantics", async () => {
    const first = await importLegacySnapshot({
      importProject: defaultProject,
      eventStore: runtime.eventStore,
      inputPaths: [snapshotPath],
    });

    expect(first.filesRead).toBe(1);
    expect(first.recordsRead).toBe(11);
    expect(first.translatedEvents).toBe(12);
    expect(first.importedEvents).toBe(12);
    expect(first.skippedDuplicates).toBe(0);
    expect(first.quarantined).toHaveLength(2);
    expect(first.importedTypeCounts.conversation).toBe(1);
    expect(first.importedTypeCounts.note).toBe(2);
    expect(first.importedTypeCounts.task_start).toBe(2);
    expect(first.importedTypeCounts.task_update).toBe(2);
    expect(first.importedTypeCounts.task_complete).toBe(1);
    expect(first.projectCounts.datacore).toBe(3);
    expect(first.projectCounts.openclaw).toBe(4);
    expect(first.projectCounts.memobridge).toBe(4);
    expect(first.projectCounts["syntion-business-platform"]).toBe(1);

    const second = await importLegacySnapshot({
      importProject: defaultProject,
      eventStore: runtime.eventStore,
      inputPaths: [snapshotPath],
    });

    expect(second.importedEvents).toBe(0);
    expect(second.translatedEvents).toBe(12);
    expect(second.skippedDuplicates).toBe(12);
    expect(second.quarantined).toHaveLength(2);

    const importedConversation = await runtime.memoryService.listEvents({
      limit: 20,
      project: "datacore",
      source: "claude-desktop",
      type: "conversation",
    });
    expect(importedConversation.count).toBe(1);
    expect(importedConversation.results[0]?.eventId).toBe(
      "11111111-1111-4111-8111-111111111111",
    );
    expect(importedConversation.results[0]?.source).toBe("claude-desktop");

    const importedSearch = await runtime.memoryService.searchEvents({
      limit: 10,
      project: "datacore",
      query: "shared office history",
    });
    expect(importedSearch.count).toBe(1);
    expect(importedSearch.results[0]?.type).toBe("note");

    const openclawTasks = await runtime.tasksService.listTasks({
      limit: 10,
      project: "openclaw",
      taskId: "R15",
      status: "all",
    });
    expect(openclawTasks.count).toBe(1);
    expect(openclawTasks.tasks[0]?.status).toBe("rework");
    expect(openclawTasks.tasks[0]?.assignedTo).toBe("codex");
    expect(openclawTasks.tasks[0]?.summary).toContain("single source of truth");

    const memobridgeTasks = await runtime.tasksService.listTasks({
      limit: 10,
      project: "memobridge",
      taskId: "MB-T12",
      status: "all",
    });
    expect(memobridgeTasks.count).toBe(1);
    expect(memobridgeTasks.tasks[0]?.status).toBe("completed");
    expect(memobridgeTasks.tasks[0]?.summary).toContain("carry the imported history");

    const facts = await runtime.factsService.listFacts({
      limit: 10,
      project: "datacore",
      type: "decision",
    });
    expect(facts.count).toBe(1);
    expect(facts.results[0]?.summary).toBe("Use the runtime import path before read cutover.");
    expect(facts.results[0]?.tags).toEqual(["migration", "decision"]);

    const questions = await runtime.questionsService.listQuestions({
      directedTo: "codex",
      limit: 10,
      project: "memobridge",
      status: "answered",
      taskId: "MB-T12",
    });
    expect(questions.count).toBe(1);
    expect(questions.questions[0]?.answer?.source).toBe("codex");

    const syntionEvents = await runtime.memoryService.listEvents({
      limit: 10,
      project: "syntion-business-platform",
      type: "session_briefing",
    });
    expect(syntionEvents.count).toBe(1);
  });
});
