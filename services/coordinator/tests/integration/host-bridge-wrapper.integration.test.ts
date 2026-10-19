import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const tempDirs = new Set<string>();
const wrapperPath = resolve(import.meta.dir, "../../../../deploy/workers/ai-team/dispatch-via-host-bridge.sh");

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "datacore-host-bridge-wrapper-"));
  tempDirs.add(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all([...tempDirs].map(async (dir) => {
    tempDirs.delete(dir);
    await rm(dir, { force: true, recursive: true });
  }));
});

describe("AI-team host bridge dispatch wrapper", () => {
  test("fails fast when task project is missing", async () => {
    const child = Bun.spawn({
      cmd: ["/bin/sh", wrapperPath],
      env: {
        BUN_BIN: process.execPath,
        CURL_BIN: "/usr/bin/curl",
        DATACORE_RUNTIME_BEARER_TOKEN: "runtime-token",
        DATACORE_TARGET_AGENT: "codex-review@gpt-6.1-sol",
        DATACORE_TASK_ID: "review-001",
        DATACORE_TASK_SUMMARY: "Review the design",
        DATACORE_WORKER_BRIDGE_TOKEN: "bridge-token",
        DATACORE_WORKER_BRIDGE_URL: "http://127.0.0.1:9",
        WORKER_RUNTIME_URL: "http://127.0.0.1:9",
      },
      stderr: "pipe",
      stdout: "pipe",
    });

    const [exitCode, stderr] = await Promise.all([
      child.exited,
      new Response(child.stderr).text(),
    ]);

    expect(exitCode).toBe(1);
    expect(stderr).toContain("DATACORE_TASK_PROJECT is required.");
  });

  test("does not fall back to worker token for forwarded ack", async () => {
    const child = Bun.spawn({
      cmd: ["/bin/sh", wrapperPath],
      env: {
        BUN_BIN: process.execPath,
        CURL_BIN: "/usr/bin/curl",
        DATACORE_TARGET_AGENT: "codex-review@gpt-6.1-sol",
        DATACORE_TASK_ID: "review-001",
        DATACORE_TASK_PROJECT: "Project-A",
        DATACORE_TASK_SUMMARY: "Review the design",
        DATACORE_WORKER_BRIDGE_TOKEN: "bridge-token",
        DATACORE_WORKER_BRIDGE_URL: "http://127.0.0.1:9",
        WORKER_RUNTIME_TOKEN: "worker-token",
        WORKER_RUNTIME_URL: "http://127.0.0.1:9",
      },
      stderr: "pipe",
      stdout: "pipe",
    });

    const [exitCode, stderr] = await Promise.all([
      child.exited,
      new Response(child.stderr).text(),
    ]);

    expect(exitCode).toBe(1);
    expect(stderr).toContain("DATACORE_RUNTIME_BEARER_TOKEN is required");
  });

  test("preserves review task context while recording launch evidence", async () => {
    const workspace = await createTempDir();
    let bridgePayload: Record<string, unknown> | undefined;
    let runtimePayload: Record<string, unknown> | undefined;
    let runtimeForwardedAgent: string | null = null;

    const bridge = Bun.serve({
      async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname !== "/dispatch") {
          return Response.json({ error: "not_found" }, { status: 404 });
        }
        expect(request.headers.get("authorization")).toBe("Bearer bridge-token");
        bridgePayload = await request.json() as Record<string, unknown>;
        return Response.json({
          accepted: true,
          agent_id: bridgePayload.agent_id,
          launcher: "codex",
          log_path: join(workspace, "worker.log"),
          pid: 12345,
          workspace,
        }, { status: 202 });
      },
      hostname: "127.0.0.1",
      port: 0,
    });

    const runtime = Bun.serve({
      async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname !== "/api/v1/tasks/review-001" || request.method !== "PATCH") {
          return Response.json({ error: "not_found" }, { status: 404 });
        }
        expect(request.headers.get("authorization")).toBe("Bearer runtime-token");
        runtimeForwardedAgent = request.headers.get("x-datacore-forwarded-agent");
        runtimePayload = await request.json() as Record<string, unknown>;
        return Response.json({ ok: true });
      },
      hostname: "127.0.0.1",
      port: 0,
    });

    try {
      const child = Bun.spawn({
        cmd: ["/bin/sh", wrapperPath],
        env: {
          BUN_BIN: process.execPath,
          CURL_BIN: "/usr/bin/curl",
          DATACORE_RUNTIME_BEARER_TOKEN: "runtime-token",
          DATACORE_TARGET_AGENT: "codex-review@gpt-6.1-sol",
          DATACORE_TASK_ASSIGNED_TO: "codex-review@gpt-6.1-sol",
          DATACORE_TASK_CONTEXT_JSON: JSON.stringify({
            action: "delegate",
            authenticated_agent_id: "legacy-shared",
            metadata: { workspace },
            requested_assigned_to: "codex-review@gpt-6.1-sol",
            review_for: "source-task-001",
          }),
          DATACORE_TASK_ID: "review-001",
          DATACORE_TASK_PHASE: "review",
          DATACORE_TASK_PROJECT: "Project-A",
          DATACORE_TASK_SUMMARY: "Review the design",
          DATACORE_TASK_TYPE: "review",
          DATACORE_TASK_WORKSPACE: workspace,
          DATACORE_WORKER_BRIDGE_TOKEN: "bridge-token",
          DATACORE_WORKER_BRIDGE_URL: `http://127.0.0.1:${bridge.port}`,
          WORKER_RUNTIME_URL: `http://127.0.0.1:${runtime.port}`,
        },
        stderr: "pipe",
        stdout: "pipe",
      });

      const [exitCode, stdout, stderr] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);

      expect(exitCode).toBe(0);
      expect(stderr).toBe("");
      expect(stdout).toContain("\"accepted\":true");
      expect(bridgePayload?.workspace).toBe(workspace);
      expect(String(runtimeForwardedAgent)).toBe("codex-review@gpt-6.1-sol");
      expect(runtimePayload?.status).toBe("in_progress");
      expect(runtimePayload?.project).toBe("Project-A");
      expect(runtimePayload?.source).toBe("codex-review@gpt-6.1-sol");
      expect(runtimePayload?.context).toEqual({
        assigned_to: "codex-review@gpt-6.1-sol",
        host_bridge_log_path: join(workspace, "worker.log"),
        launch_workspace: workspace,
        metadata: { workspace },
        phase: "review",
        review_for: "source-task-001",
        task_type: "review",
      });
    } finally {
      bridge.stop(true);
      runtime.stop(true);
    }
  });
});
