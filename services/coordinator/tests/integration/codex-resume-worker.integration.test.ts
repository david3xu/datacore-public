import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

import {
  startMockRuntimeServer,
  type MockRuntimeServer,
} from "@datacore/platform-test-support/mock-runtime";

const apiKey = "coordinator-codex-worker-test-api-key";
const defaultProject = `coordinator-codex-worker-${randomUUID().slice(0, 8)}`;
let serverPort = 0;
const workerScript = resolve(import.meta.dir, "../../../../deploy/workers/ai-team/codex-resume-worker.sh");

let runtime: MockRuntimeServer | undefined;
let workerToken = "";
const tempDirs = new Set<string>();

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "datacore-codex-worker-"));
  tempDirs.add(dir);
  return dir;
}

async function createFile(directory: string, name: string, body: string): Promise<string> {
  const path = join(directory, name);
  await writeFile(path, body, { mode: 0o755 });
  return path;
}

async function request(path: string, token: string, init?: RequestInit): Promise<Response> {
  return fetch(`http://127.0.0.1:${serverPort}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
}

async function listWorkerSessionEvents(project: string): Promise<
  ReadonlyArray<{
    readonly content: string;
    readonly context?: Record<string, unknown>;
    readonly event_id: string;
    readonly source: string;
  }>
> {
  const response = await request(
    `/api/v1/events?project=${encodeURIComponent(project)}&type=worker_session&limit=50`,
    apiKey,
  );
  expect(response.status).toBe(200);
  const payload = (await response.json()) as {
    readonly events: ReadonlyArray<{
      readonly content: string;
      readonly context?: Record<string, unknown>;
      readonly event_id: string;
      readonly source: string;
    }>;
  };
  return payload.events;
}

async function createFakeCodex(
  directory: string,
  recordPath: string,
): Promise<string> {
  return await createFile(
    directory,
    "codex",
    [
      "#!/bin/sh",
      "set -eu",
      "mode=exec",
      "requested_session_id=",
      "if [ \"$1\" = \"exec\" ]; then",
      "  shift",
      "else",
      "  echo \"expected exec\" >&2",
      "  exit 2",
      "fi",
      "if [ \"${1:-}\" = \"resume\" ]; then",
      "  mode=resume",
      "  requested_session_id=${2:-}",
      "  shift 2",
      "fi",
      "output_last=",
      "prompt=",
      "while [ $# -gt 0 ]; do",
      "  case \"$1\" in",
      "    -o|--output-last-message)",
      "      output_last=$2",
      "      shift 2",
      "      ;;",
      "    --json)",
      "      shift",
      "      ;;",
      "    *)",
      "      prompt=$1",
      "      shift",
      "      ;;",
      "  esac",
      "done",
      "if [ \"$mode\" = \"resume\" ]; then",
      "  thread_id=${FAKE_CODEX_RESUME_THREAD_ID:-$requested_session_id}",
      "else",
      "  thread_id=${FAKE_CODEX_NEW_THREAD_ID:-fake-thread-new}",
      "fi",
      "printf '%s|%s|%s\\n' \"$mode\" \"$requested_session_id\" \"$prompt\" >> \"" + recordPath + "\"",
      "printf '{\"type\":\"thread.started\",\"thread_id\":\"%s\"}\\n' \"$thread_id\"",
      "printf '{\"type\":\"turn.started\"}\\n'",
      "printf '{\"type\":\"item.completed\",\"item\":{\"id\":\"item_0\",\"type\":\"agent_message\",\"text\":\"fake-ok\"}}\\n'",
      "printf '{\"type\":\"turn.completed\",\"usage\":{\"input_tokens\":1,\"cached_input_tokens\":0,\"output_tokens\":1}}\\n'",
      "if [ -n \"$output_last\" ]; then",
      "  printf 'fake-ok' > \"$output_last\"",
      "fi",
      "",
    ].join("\n"),
  );
}

async function runWorker(
  env: Record<string, string>,
): Promise<{ readonly exitCode: number; readonly stderr: string; readonly stdout: string }> {
  const process = Bun.spawn({
    cmd: ["/bin/sh", workerScript],
    env,
    stderr: "pipe",
    stdout: "pipe",
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    process.exited,
    new Response(process.stdout).text(),
    new Response(process.stderr).text(),
  ]);
  return {
    exitCode,
    stderr,
    stdout,
  };
}

describe("Codex resume-capable worker adapter integration", () => {
  beforeAll(async () => {
    // Port 0: the OS picks a free port and the mock reports it through
    // baseUrl. Reserving a port and releasing it first races other sockets.
    runtime = startMockRuntimeServer({
      defaultProject,
      httpApiKey: apiKey,
      httpPort: 0,
      taskEvidenceGateProjects: [],
    });
    serverPort = Number(new URL(runtime.baseUrl).port);

    workerToken = (
      await runtime.createAgent({
        agentId: "codex",
        scopes: ["events:write"],
      })
    ).token;
  });

  afterEach(async () => {
    await Promise.all(
      [...tempDirs].map(async (dir) => {
        tempDirs.delete(dir);
        await rm(dir, { force: true, recursive: true });
      }),
    );
  });

  afterAll(async () => {
    await runtime?.shutdown();
  });

  test("first dispatch creates a Codex session and second dispatch resumes the same session id", async () => {
    const project = `${defaultProject}-resume`;
    const tempDir = await createTempDir();
    const recordPath = join(tempDir, "fake-codex-record.log");
    const fakeCodex = await createFakeCodex(tempDir, recordPath);
    const first = await runWorker({
      DATACORE_CODEX_BIN: fakeCodex,
      DATACORE_TARGET_AGENT: "codex",
      DATACORE_TASK_ID: "task-first",
      DATACORE_TASK_PROJECT: project,
      DATACORE_TASK_SUMMARY: "Handle the first task",
      DATACORE_WORKER_TOOL: "codex",
      FAKE_CODEX_NEW_THREAD_ID: "codex-thread-1",
      PATH: `${tempDir}:/usr/bin:/bin`,
      WORKER_RUNTIME_TOKEN: workerToken,
      WORKER_RUNTIME_URL: `http://127.0.0.1:${serverPort}`,
    });

    expect(first.exitCode).toBe(0);
    expect(first.stdout.trim()).toBe("fake-ok");

    const firstEvents = await listWorkerSessionEvents(project);
    expect(firstEvents).toHaveLength(1);
    const firstEvent = firstEvents[0]!;
    expect(firstEvent.source).toBe("codex");
    expect(firstEvent.context?.external_session_id).toBe("codex-thread-1");
    expect(firstEvent.context?.tool).toBe("codex");
    expect(firstEvent.context?.state).toBe("active");
    expect(firstEvent.context?.last_resumed_at).toBeUndefined();

    const second = await runWorker({
      DATACORE_CODEX_BIN: fakeCodex,
      DATACORE_EXTERNAL_SESSION_ID: "codex-thread-1",
      DATACORE_SESSION_DISPATCH_MODE: "resumed",
      DATACORE_SESSION_OPENED_AT: String(firstEvent.context?.opened_at),
      DATACORE_TARGET_AGENT: "codex",
      DATACORE_TASK_ID: "task-second",
      DATACORE_TASK_PROJECT: project,
      DATACORE_TASK_SUMMARY: "Handle the follow-up task",
      DATACORE_WORKER_TOOL: "codex",
      FAKE_CODEX_RESUME_THREAD_ID: "codex-thread-1",
      PATH: `${tempDir}:/usr/bin:/bin`,
      WORKER_RUNTIME_TOKEN: workerToken,
      WORKER_RUNTIME_URL: `http://127.0.0.1:${serverPort}`,
    });

    expect(second.exitCode).toBe(0);
    expect(second.stdout.trim()).toBe("fake-ok");

    const secondEvents = await listWorkerSessionEvents(project);
    expect(secondEvents).toHaveLength(2);
    const resumedEvent = secondEvents[1]!;
    expect(resumedEvent.context?.external_session_id).toBe("codex-thread-1");
    expect(resumedEvent.context?.opened_at).toBe(firstEvent.context?.opened_at);
    expect(resumedEvent.context?.last_resumed_at).toBeDefined();
    expect(resumedEvent.content).toContain("resumed worker session");

    const record = await Bun.file(recordPath).text();
    expect(record).toContain("exec||");
    expect(record).toContain("resume|codex-thread-1|");
  });

  test("missing resumed session id falls back cleanly to a new Codex session", async () => {
    const project = `${defaultProject}-missing`;
    const tempDir = await createTempDir();
    const recordPath = join(tempDir, "fake-codex-record.log");
    const fakeCodex = await createFakeCodex(tempDir, recordPath);

    const result = await runWorker({
      DATACORE_CODEX_BIN: fakeCodex,
      DATACORE_SESSION_DISPATCH_MODE: "resumed",
      DATACORE_TARGET_AGENT: "codex",
      DATACORE_TASK_ID: "task-missing-session",
      DATACORE_TASK_PROJECT: project,
      DATACORE_TASK_SUMMARY: "Missing session fallback",
      DATACORE_WORKER_TOOL: "codex",
      FAKE_CODEX_NEW_THREAD_ID: "codex-thread-fallback",
      PATH: `${tempDir}:/usr/bin:/bin`,
      WORKER_RUNTIME_TOKEN: workerToken,
      WORKER_RUNTIME_URL: `http://127.0.0.1:${serverPort}`,
    });

    expect(result.exitCode).toBe(0);

    const events = await listWorkerSessionEvents(project);
    const fallbackEvent = events[0]!;
    expect(fallbackEvent.context?.external_session_id).toBe("codex-thread-fallback");
    expect(fallbackEvent.content).toContain("missing_session fallback");

    const record = await Bun.file(recordPath).text();
    expect(record.trim()).toContain("exec||");
  });

  test("stale-session fallback remains explicit while creating a new Codex session", async () => {
    const project = `${defaultProject}-stale`;
    const tempDir = await createTempDir();
    const recordPath = join(tempDir, "fake-codex-record.log");
    const fakeCodex = await createFakeCodex(tempDir, recordPath);

    const result = await runWorker({
      DATACORE_CODEX_BIN: fakeCodex,
      DATACORE_SESSION_DISPATCH_MODE: "new_session",
      DATACORE_SESSION_FALLBACK_REASON: "stale_session",
      DATACORE_TARGET_AGENT: "codex",
      DATACORE_TASK_ID: "task-stale-session",
      DATACORE_TASK_PROJECT: project,
      DATACORE_TASK_SUMMARY: "Stale session fallback",
      DATACORE_WORKER_TOOL: "codex",
      FAKE_CODEX_NEW_THREAD_ID: "codex-thread-stale-fallback",
      PATH: `${tempDir}:/usr/bin:/bin`,
      WORKER_RUNTIME_TOKEN: workerToken,
      WORKER_RUNTIME_URL: `http://127.0.0.1:${serverPort}`,
    });

    expect(result.exitCode).toBe(0);

    const events = await listWorkerSessionEvents(project);
    const fallbackEvent = events[0]!;
    expect(fallbackEvent.context?.external_session_id).toBe("codex-thread-stale-fallback");
    expect(fallbackEvent.content).toContain("stale_session fallback");
  });
});
