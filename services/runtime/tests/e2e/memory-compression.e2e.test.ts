import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

import { Pool } from "pg";

import { startRuntimeServer, type RunningServer } from "../../src/app/server.ts";

const databaseUrl = process.env.DATACORE_TEST_DATABASE_URL ?? "";
const apiKey = "memory-proof-api-key";
const encryptionKey = "memory-proof-encryption-key";
const defaultProject = `memory-default-${randomUUID().slice(0, 8)}`;
const positiveProject = `memory-positive-${randomUUID().slice(0, 8)}`;
const negativeProject = `memory-negative-${randomUUID().slice(0, 8)}`;
let serverPort = 0; // OS-assigned; read back from the started server
const repoRoot = join(import.meta.dir, "..", "..", "..", "..");
const captureScript = join(repoRoot, "packages", "memory-tools", "capture.ts");
const compressScript = join(repoRoot, "packages", "memory-tools", "compression.ts");
const decoder = new TextDecoder();

let runtime: RunningServer | undefined;
let pool: Pool | undefined;

async function request(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`http://127.0.0.1:${serverPort}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
}

async function runHelper(args: string[]): Promise<{
  exitCode: number;
  stderr: string;
  stdout: string;
}> {
  const proc = Bun.spawn(["bun", ...args], {
    cwd: repoRoot,
    env: process.env,
    stderr: "pipe",
    stdout: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    new Response(proc.stderr).arrayBuffer(),
    proc.exited,
  ]);

  return {
    exitCode,
    stderr: decoder.decode(stderr),
    stdout: decoder.decode(stdout),
  };
}

function expectHelperSucceeded(result: {
  exitCode: number;
  stderr: string;
  stdout: string;
}): void {
  if (result.exitCode !== 0 || result.stderr !== "") {
    throw new Error(
      `helper failed with exit=${result.exitCode} stdout=${result.stdout} stderr=${result.stderr}`,
    );
  }
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
}

describe("memory compression proof (requires DATACORE_TEST_DATABASE_URL)", () => {
  beforeAll(async () => {
    if (!databaseUrl) {
      throw new Error(
        "DATACORE_TEST_DATABASE_URL is required for memory-compression proof coverage.",
      );
    }

    pool = new Pool({ connectionString: databaseUrl });
    runtime = await startRuntimeServer({
      databaseUrl,
      defaultProject,
      encryptionKey,
      httpApiKey: apiKey,
      httpPort: 0,
      searchBackend: "postgres",
      storageBackend: "postgres",
    });
    serverPort = runtime.port;
  });

  afterAll(async () => {
    if (pool) {
      await pool.query("DELETE FROM projected_facts WHERE project = ANY($1::text[])", [
        [defaultProject, positiveProject, negativeProject],
      ]);
      await pool.query("SET datacore.allow_event_mutation = 'on'");
      await pool.query("DELETE FROM events WHERE project = ANY($1::text[])", [
        [defaultProject, positiveProject, negativeProject],
      ]);
      await pool.query("RESET datacore.allow_event_mutation");
    }
    await runtime?.shutdown();
    await pool?.end();
  });

  test(
    "captures, compresses, retrieves, and warm-starts memory from Runtime truth",
    async () => {
      const sessionId = `memory-session-${randomUUID().slice(0, 8)}`;
      const taskId = `memory-task-${randomUUID().slice(0, 8)}`;
      const proofPhrase = `memory proof keeps search and warm_start aligned ${Date.now()}`;

      const capture = await runHelper([
        captureScript,
        "--runtime-url",
        `http://127.0.0.1:${serverPort}/mcp`,
        "--token",
        apiKey,
        "--timeout",
        "30",
        "--project",
        positiveProject,
        "--source",
        "claude-code",
        "--content",
        `${proofPhrase} from a captured observation.`,
        "--origin-client",
        "claude-code",
        "--origin-session-id",
        sessionId,
        "--task-id",
        taskId,
        "--phase",
        "implementation",
        "--redaction-state",
        "redacted",
        "--strict",
      ]);
      expectHelperSucceeded(capture);

      const storedCapture = await request(
        `/api/v1/events?project=${encodeURIComponent(positiveProject)}&source=claude-code&type=conversation`,
      );
      expect(storedCapture.status).toBe(200);
      const storedCaptureBody = (await storedCapture.json()) as {
        count: number;
        events: Array<{
          content: string;
          context?: { memory_kind?: string; origin_session_id?: string; task_id?: string };
          event_id: string;
        }>;
      };
      expect(storedCaptureBody.count).toBe(1);
      expect(storedCaptureBody.events[0]?.context?.memory_kind).toBe("observation");
      expect(storedCaptureBody.events[0]?.context?.origin_session_id).toBe(sessionId);
      expect(storedCaptureBody.events[0]?.context?.task_id).toBe(taskId);
      expect(storedCaptureBody.events[0]?.content).toContain(proofPhrase);
      const capturedEventId = storedCaptureBody.events[0]?.event_id;
      expect(capturedEventId).toBeTruthy();

      const candidateBeforeCompression = await request(
        "/api/v1/memory/compression-candidates"
          + `?project=${encodeURIComponent(positiveProject)}`
          + "&memory_kind=observation"
          + `&origin_session_id=${encodeURIComponent(sessionId)}`,
      );
      expect(candidateBeforeCompression.status).toBe(200);
      const candidateBeforeCompressionBody = (await candidateBeforeCompression.json()) as {
        candidates: Array<{
          compression_recommended: boolean;
          latest_briefing: null | { event_id: string };
          reason: string;
          uncompressed_event_ids: string[];
        }>;
        count: number;
        read_model: {
          kind: string;
          projection: string;
          rebuild_required: boolean;
          scheduler_required: boolean;
          source_of_truth: string;
        };
        source_event_count: number;
      };
      expect(candidateBeforeCompressionBody.read_model).toEqual({
        kind: "runtime_event_scan",
        projection: "derived_in_request",
        rebuild_required: false,
        scheduler_required: false,
        source_of_truth: "events",
      });
      expect(candidateBeforeCompressionBody.count).toBe(1);
      expect(candidateBeforeCompressionBody.source_event_count).toBe(1);
      expect(candidateBeforeCompressionBody.candidates[0]).toMatchObject({
        compression_recommended: true,
        latest_briefing: null,
        reason: "no_linked_briefing",
        uncompressed_event_ids: [capturedEventId as string],
      });

      const compression = await runHelper([
        compressScript,
        "--runtime-url",
        `http://127.0.0.1:${serverPort}/mcp`,
        "--token",
        apiKey,
        "--timeout",
        "30",
        "--project",
        positiveProject,
        "--origin-session-id",
        sessionId,
        "--limit",
        "25",
        "--output-source",
        "claude-code",
        "--redaction-state",
        "redacted",
        "--strict",
      ]);
      expectHelperSucceeded(compression);

      const storedBriefings = await request(
        `/api/v1/events?project=${encodeURIComponent(positiveProject)}&type=session_briefing`,
      );
      expect(storedBriefings.status).toBe(200);
      const storedBriefingsBody = (await storedBriefings.json()) as {
        count: number;
        events: Array<{
          context?: {
            compression_source?: string;
            origin_session_id?: string;
            summary_of_event_ids?: string[];
          };
          project: string;
          type: string;
        }>;
      };
      expect(storedBriefingsBody.count).toBe(1);
      expect(storedBriefingsBody.events[0]?.project).toBe(positiveProject);
      expect(storedBriefingsBody.events[0]?.type).toBe("session_briefing");
      expect(storedBriefingsBody.events[0]?.context?.compression_source).toBe("worker");
      expect(storedBriefingsBody.events[0]?.context?.origin_session_id).toBe(sessionId);
      expect(storedBriefingsBody.events[0]?.context?.summary_of_event_ids).toContain(
        capturedEventId as string,
      );

      const candidateAfterCompression = await request(
        "/api/v1/memory/compression-candidates"
          + `?project=${encodeURIComponent(positiveProject)}`
          + "&memory_kind=observation"
          + `&origin_session_id=${encodeURIComponent(sessionId)}`,
      );
      expect(candidateAfterCompression.status).toBe(200);
      const candidateAfterCompressionBody = (await candidateAfterCompression.json()) as {
        candidates: Array<{
          compression_recommended: boolean;
          reason: string;
          uncompressed_event_ids: string[];
        }>;
      };
      expect(candidateAfterCompressionBody.candidates[0]).toMatchObject({
        compression_recommended: false,
        reason: "fresh",
        uncompressed_event_ids: [],
      });

      const search = await request(
        "/api/v1/search"
          + `?q=${encodeURIComponent(proofPhrase)}`
          + `&project=${encodeURIComponent(positiveProject)}`
          + "&retrieval=memory"
          + `&origin_session_id=${encodeURIComponent(sessionId)}`,
      );
      expect(search.status).toBe(200);
      const searchPayload = (await search.json()) as {
        count: number;
        read_model: {
          future_projection: string;
          kind: string;
          projection: string;
          rebuild_required: boolean;
          source_of_truth: string;
        };
        results: Array<{
          context?: { compression_source?: string };
          eventId: string;
          type: string;
        }>;
        retrieval: string;
      };
      expect(searchPayload.retrieval).toBe("memory");
      expect(searchPayload.read_model).toEqual({
        future_projection: "optional_vector_projection",
        kind: "postgres_fts",
        optional_projection: {
          fallback_read_model: "postgres_fts",
          identity_key: "event_id",
          kind: "semantic_vector",
          rebuild_strategy: "replay_runtime_events",
          required: false,
          source_of_truth: "events",
          status: "not_configured",
        },
        projection: "events.search_document",
        rebuild_required: false,
        source_of_truth: "events",
      });
      expect(searchPayload.count).toBe(2);
      expect(searchPayload.results.map((result) => result.type).sort()).toEqual([
        "conversation",
        "session_briefing",
      ]);
      expect(
        searchPayload.results.some(
          (result) =>
            result.type === "session_briefing"
            && result.context?.compression_source === "worker",
        ),
      ).toBe(true);

      const warmStart = await request("/api/v1/warm-start", {
        body: JSON.stringify({
          agent: "claude-code",
          limit: 10,
          project: positiveProject,
        }),
        method: "POST",
      });
      expect(warmStart.status).toBe(200);
      const warmStartPayload = (await warmStart.json()) as {
        layers_included: string[];
        preamble: string;
      };
      expect(warmStartPayload.layers_included).toContain("L5");
      expect(warmStartPayload.preamble).toContain(proofPhrase);
      expect(warmStartPayload.preamble).toContain(
        "Compressed memory briefing from Runtime observations:",
      );

      const lateObservation = await request("/api/v1/events", {
        body: JSON.stringify({
          content: `${proofPhrase} from a later observation.`,
          context: {
            memory_kind: "observation",
            origin_client: "claude-code",
            origin_session_id: sessionId,
            phase: "implementation",
            redaction_state: "redacted",
            task_id: taskId,
          },
          project: positiveProject,
          source: "claude-code",
          type: "note",
        }),
        method: "POST",
      });
      expect(lateObservation.status).toBe(201);
      const lateObservationBody = (await lateObservation.json()) as { event_id: string };

      const candidateAfterNewEvent = await request(
        "/api/v1/memory/compression-candidates"
          + `?project=${encodeURIComponent(positiveProject)}`
          + "&memory_kind=observation"
          + `&origin_session_id=${encodeURIComponent(sessionId)}`,
      );
      expect(candidateAfterNewEvent.status).toBe(200);
      const candidateAfterNewEventBody = (await candidateAfterNewEvent.json()) as {
        candidates: Array<{
          compression_recommended: boolean;
          reason: string;
          uncompressed_event_ids: string[];
        }>;
        source_event_count: number;
      };
      expect(candidateAfterNewEventBody.source_event_count).toBe(2);
      expect(candidateAfterNewEventBody.candidates[0]).toMatchObject({
        compression_recommended: true,
        reason: "new_events_since_latest_briefing",
        uncompressed_event_ids: [lateObservationBody.event_id],
      });
    },
    20_000,
  );

  test(
    "memory-helper failure stays non-blocking for task creation, claiming, and lifecycle control",
    async () => {
      const failedCapture = await runHelper([
        captureScript,
        "--runtime-url",
        "http://127.0.0.1:9",
        "--timeout",
        "0.1",
        "--source",
        "claude-code",
        "--content",
        "This helper failure should not block lifecycle work.",
        "--origin-session-id",
        "offline-memory-helper",
      ]);
      expect(failedCapture.exitCode).toBe(0);
      expect(failedCapture.stderr).toContain("memory capture: Runtime delivery failed");

      const failedCompress = await runHelper([
        compressScript,
        "--runtime-url",
        "http://127.0.0.1:9",
        "--timeout",
        "0.1",
        "--origin-session-id",
        "offline-memory-helper",
        "--limit",
        "25",
        "--output-source",
        "claude-code",
        "--redaction-state",
        "redacted",
      ]);
      expect(failedCompress.exitCode).toBe(0);
      expect(failedCompress.stderr).toContain("memory compression: failed to build briefing");

      const taskId = `memory-failure-${randomUUID().slice(0, 8)}`;

      const started = await request("/api/v1/tasks", {
        body: JSON.stringify({
          assigned_to: "dc-dev-4",
          project: negativeProject,
          source: "claude-code",
          summary: "Task lifecycle stays healthy when memory helpers fail",
          task_id: taskId,
        }),
        method: "POST",
      });
      expect(started.status).toBe(201);

      const claimed = await request("/api/v1/tasks/claims", {
        body: JSON.stringify({
          lease_seconds: 60,
          project: negativeProject,
          task_id: taskId,
        }),
        method: "POST",
      });
      expect(claimed.status).toBe(201);

      const action = await request("/api/v1/task-actions", {
        body: JSON.stringify({
          action: "continue",
          project: negativeProject,
          source: "claude-desktop",
          task_id: taskId,
        }),
        method: "POST",
      });
      expect(action.status).toBe(201);
      const actionBody = (await action.json()) as {
        accepted_action: string;
        current_status: string;
        task_id: string;
      };
      expect(actionBody.accepted_action).toBe("continue");
      expect(actionBody.current_status).toBe("created");
      expect(actionBody.task_id).toBe(taskId);
    },
    20_000,
  );
});
