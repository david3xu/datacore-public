import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertGatewaySuccess, assertPlatformEvents, completedTaskMatches, updateEnvContent } from "./helpers";
import { runFullPlatformProof } from "./proof";

function tempDir(): string {
  const dir = join(tmpdir(), `datacore-full-platform-proof-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe("full platform proof helpers", () => {
  test("updates proof env ports", () => {
    expect(updateEnvContent("A=1\nDATACORE_HTTP_PORT=1\n", { DATACORE_HTTP_PORT: "2", GATEWAY_HTTP_PORT: "3" })).toBe("A=1\nDATACORE_HTTP_PORT=2\nGATEWAY_HTTP_PORT=3\n");
  });

  test("matches completed task payloads", () => {
    expect(completedTaskMatches({ tasks: [{ task_id: "T1", status: "completed" }] }, "T1")).toBe(true);
    expect(completedTaskMatches({ tasks: [{ task_id: "T1", status: "assigned" }] }, "T1")).toBe(false);
  });

  test("uses a resumable deterministic executor for the worker-session watchdog proof", () => {
    const executors = JSON.parse(readFileSync(
      join(import.meta.dir, "../../services/coordinator/deploy/compose/executors.worker-session-proof.json"),
      "utf8",
    )) as Array<Record<string, unknown>>;
    const worker = executors.find((executor) => executor.executor_id === "quickstart-implementation-worker");
    expect(worker?.session_policy).toBe("resume_if_possible");
    expect(worker?.worker_tool).toBe("codex");
    expect(worker?.command).toEqual(["/bin/sh", "/opt/datacore-platform/deploy/workers/compose/complete-task.sh"]);
  });

  test("asserts gateway stub response", () => {
    expect(() => assertGatewaySuccess({ provider: "openai-compatible", request_id: "R1", output_text: "stub:gpt-4o-mini:ok" }, "R1")).not.toThrow();
    expect(() => assertGatewaySuccess({ provider: "other", request_id: "R1", output_text: "stub:gpt-4o-mini:ok" }, "R1")).toThrow("Expected openai-compatible");
  });

  test("asserts required platform events", () => {
    const events = ["coordination_claimed", "coordination_dispatched", "task_complete"].map((type) => ({ type, context: { task_id: "T1" } }));
    events.push({ type: "gateway_request_recorded", context: { request_id: "R1" } }, { type: "gateway_usage_recorded", context: { request_id: "R1" } });
    expect(() => assertPlatformEvents({ events }, "T1", "R1")).not.toThrow();
    expect(() => assertPlatformEvents({ events: [] }, "T1", "R1")).toThrow("Missing platform events");
  });

  test("runs proof flow through TypeScript owner", async () => {
    const root = tempDir();
    const calls: string[] = [];
    try {
      writeFileSync(
        join(root, ".env.example"),
        "DATACORE_RUNTIME_IMAGE=stale-runtime-image\nDATACORE_HTTP_PORT=1\nDATACORE_HTTP_BASE_URL=http://localhost:3001\nDATACORE_RUNTIME_URL=http://localhost:3001\nCOORDINATOR_HTTP_PORT=2\nDATACORE_COORDINATOR_URL=http://localhost:3002\nGATEWAY_HTTP_PORT=3\nDATACORE_GATEWAY_URL=http://localhost:3003\nPROVIDER_STUB_PORT=4\n",
        "utf8",
      );

      const exit = await runFullPlatformProof(
        {
          rootDir: root,
          composeProjectName: "proof-test",
          env: { DATACORE_PROOF_PROJECT: "proof-project" },
          target: "local",
        },
        {
          allocatePorts: async () => [51001, 51002, 51003, 51004, 51005],
          commandExists: () => false,
          runCommand: (cmd) => {
            calls.push(`cmd:${cmd.join(" ")}`);
            return { exitCode: cmd.join(" ").includes("compose version") ? 1 : 0, stdout: "", stderr: "" };
          },
          bootstrap: async (options) => {
            calls.push(`bootstrap:${options.env.DATACORE_COORDINATOR_PROJECT_SCOPE}:${options.env.DATACORE_PLATFORM_COMPOSE_PROJECT}`);
            calls.push(`review-auto-dispatch:${options.env.DATACORE_BOOTSTRAP_REVIEW_AUTO_DISPATCHER_ENABLED}`);
            calls.push(`escalation-watchdog:${options.env.DATACORE_BOOTSTRAP_COORDINATION_ESCALATION_WATCHDOG_ENABLED}`);
            calls.push(`worker-session-watchdog:${options.env.DATACORE_BOOTSTRAP_WORKER_SESSION_WATCHDOG_ENABLED}`);
            calls.push(`executor-config:${options.env.DATACORE_BOOTSTRAP_EXECUTOR_CONFIG_PATH}`);
            writeFileSync(
              join(root, ".env"),
              `${readFileSync(join(root, ".env"), "utf8")}DATACORE_HTTP_API_KEY=runtime-token\nGATEWAY_CALLER_TOKEN=gateway-token\n`,
              "utf8",
            );
            return 0;
          },
          requestJson: async (url, init) => {
            calls.push(`json:${init?.method ?? "GET"}:${url}`);
            if (url.endsWith("/tasks") && init?.method === "POST") return {};
            if (url.endsWith("/events") && init?.method === "POST") {
              const body = JSON.parse(String(init.body ?? "{}")) as { type?: string };
              return body.type === "worker_session" ? { event_id: "worker-session-event-1234" } : {};
            }
            if (url.endsWith("/task-review-verdicts") && init?.method === "POST") return {};
            if (url.includes("/tasks/") && init?.method === "PATCH") return {};
            if (url.includes("/tasks?")) {
              // Answer per task_id, as the real Runtime would after each
              // scenario: reviews carry their verdict in their own events, the
              // escalated review is blocked, forks are created, and the
              // escalation leaves no close, rework or second review.
              const taskId = new URL(url).searchParams.get("task_id") ?? "";
              // Memory events stay out of task listings: a note and a lesson
              // logged against the task leave only its lifecycle events.
              if (taskId === "platform-proof-memory-1234") {
                return {
                  tasks: [{
                    event_count: 2,
                    events: [{ type: "task_start" }, { type: "task_complete" }],
                    status: "completed",
                    task_id: taskId,
                  }],
                };
              }
              // Escalation watchdog: the original is retired, the retry forked
              // at complex with the original's decision link and completed.
              if (taskId === "platform-proof-watchdog-1234") return { tasks: [{ events: [], status: "failed", task_id: taskId }] };
              if (taskId === "platform-proof-recovery-1234") return { tasks: [{ events: [], status: "failed", task_id: taskId }] };
              if (taskId === "platform-proof-recovery-1234-retry-1") {
                return {
                  tasks: [{
                    events: [{
                      context: {
                        datacore_recovery_actual_failure_class: "project_workspace_mapping_missing",
                        decision_ref: "platform-proof-recovery-decision",
                        retry_of: "platform-proof-recovery-1234",
                      },
                      type: "task_start",
                    }],
                    status: "completed",
                    task_id: taskId,
                  }],
                };
              }
              if (taskId === "platform-proof-worker-session-1234") {
                return { tasks: [{ events: [], status: "failed", task_id: taskId }] };
              }
              if (taskId === "platform-proof-worker-session-1234-retry-1") {
                return {
                  tasks: [{
                    events: [{
                      context: {
                        datacore_recovery_external_session_id: "codex-thread-platform-proof-worker-session-1234",
                        datacore_recovery_reason: "stale_worker_session",
                        datacore_recovery_worker_session_event_id: "worker-session-event-1234",
                        datacore_recovery_worker_tool: "codex",
                        decision_ref: "platform-proof-worker-session-decision-1234",
                        retry_of: "platform-proof-worker-session-1234",
                      },
                      type: "task_start",
                    }, {
                      context: {
                        external_session_id: "codex-thread-platform-proof-worker-session-1234",
                        recovery_reason: "stale_worker_session",
                        session_dispatch_mode: "resumed",
                        worker_session_event_id: "worker-session-event-1234",
                        worker_tool: "codex",
                      },
                      type: "coordination_dispatched",
                    }],
                    status: "completed",
                    task_id: taskId,
                  }],
                };
              }
              if (taskId === "platform-proof-watchdog-1234-retry-1") {
                return {
                  tasks: [{
                    events: [{
                      context: {
                        decision_ref: "platform-proof-watchdog-decision",
                        retry_of: "platform-proof-watchdog-1234",
                        task_complexity: "complex",
                      },
                      type: "task_start",
                    }],
                    status: "completed",
                    task_id: taskId,
                  }],
                };
              }
              const escalatedImpl = "platform-proof-escalate-1234";
              if (taskId.startsWith(`${escalatedImpl}-`) && taskId !== `${escalatedImpl}-review`) return { tasks: [] };
              const verdicts: Record<string, string> = {
                "platform-proof-escalate-1234-review": "escalated",
                "platform-proof-impl-1234-review": "approved",
                "platform-proof-rework-1234-review": "rework_requested",
              };
              const status = taskId === `${escalatedImpl}-review`
                ? "blocked"
                : taskId.endsWith("-close") || taskId.endsWith("-rework") ? "created" : "completed";
              const verdict = verdicts[taskId];
              return {
                tasks: [{
                  events: verdict ? [{ context: { review_verdict: verdict }, type: "task_review_verdict" }] : [],
                  status,
                  task_id: taskId,
                }],
              };
            }
            if (url.endsWith("/v1/requests")) {
              return { provider: "openai-compatible", request_id: "platform-proof-request-1234", output_text: "stub:gpt-4o-mini:ok" };
            }
            if (url.includes("/events?")) {
              const requiredEvents = [
                { type: "coordination_claimed", context: { task_id: "platform-proof-task-1234" } },
                { type: "coordination_dispatched", context: { task_id: "platform-proof-task-1234" } },
                { type: "task_complete", context: { task_id: "platform-proof-task-1234" } },
                { type: "gateway_request_recorded", context: { request_id: "platform-proof-request-1234" } },
                { type: "gateway_usage_recorded", context: { request_id: "platform-proof-request-1234" } },
                { type: "task_review_verdict", context: { review_verdict: "approved", task_id: "platform-proof-impl-1234-review" } },
              ];
              const type = new URL(url).searchParams.get("type");
              return { events: requiredEvents.filter((event) => event.type === type) };
            }
            throw new Error(`Unexpected request: ${url}`);
          },
          requestOk: async (url) => {
            calls.push(`ok:${url}`);
          },
          sleep: async () => {},
          nowSeconds: () => 1234,
          stdout: (message) => {
            calls.push(`stdout:${message}`);
          },
          stderr: (message) => {
            calls.push(`stderr:${message}`);
          },
        },
      );

      expect(exit).toBe(0);
      expect(readFileSync(join(root, ".env"), "utf8")).toContain("DATACORE_HTTP_PORT=51001");
      // The bridge gets an allocated port too. It used to inherit the fixed
      // 43196 from .env.example, which sits in the ephemeral range and
      // collided on a CI runner (full-platform-compatibility, 055b8f8).
      expect(readFileSync(join(root, ".env"), "utf8")).toContain("DATACORE_WORKER_BRIDGE_PORT=51005");
      expect(readFileSync(join(root, ".env"), "utf8")).toContain("DATACORE_RUNTIME_IMAGE=\n");
      expect(readFileSync(join(root, ".env"), "utf8")).toContain("DATACORE_HTTP_BASE_URL=\n");
      expect(readFileSync(join(root, ".env"), "utf8")).toContain("DATACORE_RUNTIME_URL=\n");
      expect(readFileSync(join(root, ".env"), "utf8")).toContain("DATACORE_COORDINATOR_PROJECT_SCOPE=proof-project");
      // The task-history memory gate was removed (2026-09-25), so the proof no
      // longer sets it; its scenario now checks memory events stay out.
      expect(readFileSync(join(root, ".env"), "utf8")).not.toContain("DATACORE_TASK_HISTORY_MEMORY_EVENTS_GATE_PROJECTS");
      expect(calls).toContain(
        "stdout:Task listing kept memory events out for platform-proof-memory-1234: a note and a lesson logged, none among its 2 lifecycle events",
      );
      expect(readFileSync(join(root, ".env"), "utf8")).toContain(`DATACORE_WORKER_PROJECT_WORKSPACES={"proof-project":"${root}"}`);
      expect(calls).toContain("bootstrap:proof-project:proof-test");
      expect(calls).toContain("review-auto-dispatch:true");
      expect(calls).toContain("escalation-watchdog:true");
      expect(calls).toContain("worker-session-watchdog:true");
      expect(calls).toContain("executor-config:/opt/datacore-platform/services/coordinator/deploy/compose/executors.worker-session-proof.json");
      expect(calls).toContain(
        "stdout:Recovery watchdog proved for platform-proof-recovery-1234: platform-proof-recovery-1234-retry-1 forked and completed, original retired",
      );
      expect(calls).toContain(
        "stdout:Worker-session watchdog proved for platform-proof-worker-session-1234: platform-proof-worker-session-1234-retry-1 forked from worker-session-event-1234 and completed, original retired",
      );
      expect(calls).toContain(
        "stdout:Escalation watchdog proved for platform-proof-watchdog-1234: platform-proof-watchdog-1234-retry-1 forked at complex and completed, original retired",
      );
      expect(calls).toContain(
        "stdout:Review follow-through proved for platform-proof-impl-1234: review approved, platform-proof-impl-1234-close created",
      );
      expect(calls).toContain(
        "stdout:Rework follow-through proved for platform-proof-rework-1234: review completed, platform-proof-rework-1234-review-rework created",
      );
      expect(calls).toContain(
        "stdout:Escalation proved for platform-proof-escalate-1234: review blocked, no close, rework or second review created",
      );
      expect(calls.filter((call) => call === "json:POST:http://127.0.0.1:51001/api/v1/task-review-verdicts")).toHaveLength(2);
      expect(calls).toContain("json:POST:http://127.0.0.1:51001/api/v1/tasks");
      expect(calls).toContain("json:POST:http://127.0.0.1:51003/v1/requests");
      for (const eventType of [
        "coordination_claimed",
        "coordination_dispatched",
        "task_complete",
        "gateway_request_recorded",
        "gateway_usage_recorded",
      ]) {
        expect(calls).toContain(`json:GET:http://127.0.0.1:51001/api/v1/events?project=proof-project&type=${eventType}&limit=100`);
      }
      expect(calls).toContain("ok:http://127.0.0.1:51002/ready");
      expect(calls.some((call) => call.includes("down -v --remove-orphans"))).toBe(true);
      expect(calls).toContain("stdout:Full-platform proof passed for task platform-proof-task-1234 and request platform-proof-request-1234");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
