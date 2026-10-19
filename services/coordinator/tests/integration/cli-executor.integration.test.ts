import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";

import { CliExecutor } from "../../src/executor/cli.ts";
import type { CliExecutorProfile, CoordinatorTask } from "../../src/executor/contract.ts";
import { loadExecutorProfiles } from "../../src/executor/config.ts";
import {
  AmbiguousRouteError,
  EXECUTOR_PROFILE_TOO_MANY_MATCH_REMEDIATION,
  EXECUTOR_PROFILE_ZERO_MATCH_REMEDIATION,
  RouteNotFoundError,
  TaskRouter,
} from "../../src/router/service.ts";

const tempDirs = new Set<string>();

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "datacore-coordinator-"));
  tempDirs.add(dir);
  return dir;
}

async function createScript(directory: string, name: string, body: string): Promise<string> {
  const path = join(directory, name);
  await writeFile(path, body, { mode: 0o755 });
  return path;
}

function createTask(overrides: Partial<CoordinatorTask> = {}): CoordinatorTask {
  return {
    assignedTo: "agent-alpha",
    phase: undefined,
    project: "project-alpha",
    summary: "Run the configured worker",
    taskId: `task-${randomUUID().slice(0, 8)}`,
    ...overrides,
  };
}

function createProfile(
  command: readonly string[],
  overrides: Partial<CliExecutorProfile> = {},
): CliExecutorProfile {
  return {
    command,
    envAllowlist: [],
    executorId: "exec-alpha",
    maxParallelism: 1,
    mcpToolBundles: ["implementation_worker"],
    mode: "cli",
    phases: undefined,
    retryBudget: 3,
    sessionPolicy: "new_session",
    targetAgent: "agent-alpha",
    timeoutSeconds: 5,
    ...overrides,
  };
}

afterEach(async () => {
  await Promise.all(
    [...tempDirs].map(async (dir) => {
      tempDirs.delete(dir);
      await rm(dir, { force: true, recursive: true });
    }),
  );
});

describe("Coordinator CLI executor integration", () => {
  test("router selects the CLI executor whose target agent and project filter match", async () => {
    const tempDir = await createTempDir();
    const script = await createScript(
      tempDir,
      "echo-task.sh",
      "#!/bin/sh\nprintf 'ok:%s' \"$DATACORE_TASK_ID\"\n",
    );

    const router = new TaskRouter([
      createProfile([script], {
        executorId: "exec-project-a",
        projects: ["project-alpha"],
      }),
      createProfile([script], {
        executorId: "exec-project-b",
        projects: ["project-beta"],
      }),
    ]);

    const profile = router.routeTask(createTask());
    expect(profile.executorId).toBe("exec-project-a");

    const executor = new CliExecutor(profile);
    const result = await executor.execute(createTask());
    expect(result.stdout).toContain("ok:task-");
  });

  test("classifies host bridge HTTP rejection distinctly from generic nonzero exit", async () => {
    const tempDir = await createTempDir();
    const script = await createScript(
      tempDir,
      "bridge-reject.sh",
      "#!/bin/sh\necho 'Host worker bridge dispatch failed with HTTP 502.' >&2\necho '{\"error\":\"No worker workspace configured for project: project-alpha\"}' >&2\nexit 1\n",
    );

    const executor = new CliExecutor(createProfile([script]));
    const result = await executor.execute(createTask());

    expect(result.exitCode).toBe(1);
    expect(result.failureClass).toBe("host_worker_bridge_dispatch_failed");
    expect(result.failureDetail).toContain("No worker workspace configured for project: project-alpha");
  });

  test("router prefers the executor whose phase matches when both task and profile declare phases", async () => {
    const tempDir = await createTempDir();
    const script = await createScript(
      tempDir,
      "echo-task.sh",
      "#!/bin/sh\nprintf 'ok:%s' \"$DATACORE_TASK_ID\"\n",
    );

    const router = new TaskRouter([
      createProfile([script], {
        executorId: "exec-implementation",
        phases: ["implementation"],
      }),
      createProfile([script], {
        executorId: "exec-review",
        phases: ["review"],
      }),
    ]);

    const profile = router.routeTask(
      createTask({
        assignedTo: undefined,
        phase: "review",
      }),
    );
    expect(profile.executorId).toBe("exec-review");
  });

  test("router falls back to assigned_to matching when phase is unset on either side", async () => {
    const tempDir = await createTempDir();
    const script = await createScript(
      tempDir,
      "echo-task.sh",
      "#!/bin/sh\nprintf 'ok:%s' \"$DATACORE_TASK_ID\"\n",
    );

    const router = new TaskRouter([
      createProfile([script], {
        executorId: "exec-review",
        phases: ["review"],
        targetAgent: "reviewer-alpha",
      }),
      createProfile([script], {
        executorId: "exec-implementation",
        phases: ["implementation"],
        targetAgent: "agent-alpha",
      }),
    ]);

    const profile = router.routeTask(
      createTask({
        assignedTo: "reviewer-alpha",
      }),
    );
    expect(profile.executorId).toBe("exec-review");
  });


  test("router prefers task_type-specific executor profiles over generic matches", async () => {
    const tempDir = await createTempDir();
    const script = await createScript(
      tempDir,
      "echo-task.sh",
      "#!/bin/sh\nprintf 'ok:%s' \"$DATACORE_TASK_ID\"\n",
    );

    const router = new TaskRouter([
      createProfile([script], {
        executorId: "exec-generic",
      }),
      createProfile([script], {
        executorId: "exec-memory-compression",
        taskTypes: ["memory.compression"],
      }),
    ]);

    const profile = router.routeTask(
      createTask({
        taskType: "memory.compression",
      }),
    );

    expect(profile.executorId).toBe("exec-memory-compression");
  });

  test("router selects the unique most-specific executor profile", async () => {
    const tempDir = await createTempDir();
    const script = await createScript(
      tempDir,
      "echo-task.sh",
      "#!/bin/sh\nprintf 'ok:%s' \"$DATACORE_TASK_ID\"\n",
    );

    const router = new TaskRouter([
      createProfile([script], {
        executorId: "exec-generic",
      }),
      createProfile([script], {
        executorId: "exec-project",
        projects: ["project-alpha"],
      }),
      createProfile([script], {
        executorId: "exec-project-phase-task",
        phases: ["implementation"],
        projects: ["project-alpha"],
        taskTypes: ["feature.routing"],
      }),
    ]);

    const profile = router.routeTask(
      createTask({
        phase: "implementation",
        taskType: "feature.routing",
      }),
    );

    expect(profile.executorId).toBe("exec-project-phase-task");
  });

  test("router supports explicit executor profile override through task context", async () => {
    const tempDir = await createTempDir();
    const script = await createScript(
      tempDir,
      "echo-task.sh",
      "#!/bin/sh\nprintf 'ok:%s' \"$DATACORE_TASK_ID\"\n",
    );

    const router = new TaskRouter([
      createProfile([script], {
        executorId: "exec-one",
      }),
      createProfile([script], {
        executorId: "exec-two",
      }),
    ]);

    const profile = router.routeTask(
      createTask({
        context: {
          executor_profile_id: "exec-two",
        },
      }),
    );

    expect(profile.executorId).toBe("exec-two");
  });

  test("router honors required MCP tool bundle context when selecting a profile", async () => {
    const tempDir = await createTempDir();
    const script = await createScript(
      tempDir,
      "echo-task.sh",
      "#!/bin/sh\nprintf 'ok:%s' \"$DATACORE_TASK_ID\"\n",
    );

    const router = new TaskRouter([
      createProfile([script], {
        executorId: "exec-implementation",
        mcpToolBundles: ["implementation_worker"],
      }),
      createProfile([script], {
        executorId: "exec-review",
        mcpToolBundles: ["review_worker"],
      }),
    ]);

    const profile = router.routeTask(
      createTask({
        context: {
          required_mcp_tool_bundle: "review_worker",
        },
      }),
    );

    expect(profile.executorId).toBe("exec-review");
  });

  test("router zero-match errors carry structured remediation", async () => {
    const tempDir = await createTempDir();
    const script = await createScript(
      tempDir,
      "echo-task.sh",
      "#!/bin/sh\nprintf 'ok:%s' \"$DATACORE_TASK_ID\"\n",
    );

    const router = new TaskRouter([
      createProfile([script], {
        executorId: "exec-beta",
        projects: ["project-beta"],
      }),
    ]);

    expect(() =>
      router.routeTask(
        createTask({
          assignedTo: "missing-agent",
          context: {
            executor_profile_id: "missing-profile",
          },
        }),
      )
    ).toThrow(RouteNotFoundError);

    try {
      router.routeTask(
        createTask({
          assignedTo: "missing-agent",
          context: {
            executor_profile_id: "missing-profile",
          },
        }),
      );
      throw new Error("Expected RouteNotFoundError.");
    } catch (error) {
      expect(error).toBeInstanceOf(RouteNotFoundError);
      const remediation = (error as RouteNotFoundError).remediation;
      expect(remediation.remediation_kind).toBe(
        EXECUTOR_PROFILE_ZERO_MATCH_REMEDIATION.remediation_kind,
      );
      expect(remediation.requested_profile_id).toBe("missing-profile");
      expect(remediation.registered_profiles_in_project).toEqual([]);
    }
  });

  test("router too-many-match errors carry matching profile remediation", async () => {
    const tempDir = await createTempDir();
    const script = await createScript(
      tempDir,
      "echo-task.sh",
      "#!/bin/sh\nprintf 'ok:%s' \"$DATACORE_TASK_ID\"\n",
    );

    const router = new TaskRouter([
      createProfile([script], {
        executorId: "exec-one",
      }),
      createProfile([script], {
        executorId: "exec-two",
      }),
    ]);

    try {
      router.routeTask(createTask());
      throw new Error("Expected AmbiguousRouteError.");
    } catch (error) {
      expect(error).toBeInstanceOf(AmbiguousRouteError);
      const remediation = (error as AmbiguousRouteError).remediation;
      expect(remediation.remediation_kind).toBe(
        EXECUTOR_PROFILE_TOO_MANY_MATCH_REMEDIATION.remediation_kind,
      );
      expect(remediation.matching_profiles?.map((profile) => profile.profile_id)).toEqual([
        "exec-one",
        "exec-two",
      ]);
    }
  });

  test("env allowlist passes only approved parent variables and sets task metadata", async () => {
    const tempDir = await createTempDir();
    const script = await createScript(
      tempDir,
      "inspect-env.sh",
      [
        "#!/bin/sh",
        "printf '{\"allowed\":\"%s\",\"blocked\":\"%s\",\"task_id\":\"%s\",\"task_type\":\"%s\",\"workspace\":\"%s\",\"context\":%s,\"cwd\":\"%s\"}' \\",
        "  \"${ALLOWED_SECRET-unset}\" \"${BLOCKED_SECRET-unset}\" \"$DATACORE_TASK_ID\" \"${DATACORE_TASK_TYPE-unset}\" \"${DATACORE_TASK_WORKSPACE-unset}\" \"$DATACORE_TASK_CONTEXT_JSON\" \"$PWD\"",
        "",
      ].join("\n"),
    );

    const profile = createProfile([script], {
      envAllowlist: ["ALLOWED_SECRET"],
      workingDirectory: tempDir,
    });
    const executor = new CliExecutor(profile, {
      ALLOWED_SECRET: "visible",
      BLOCKED_SECRET: "hidden",
    });

    const result = await executor.execute(createTask({
      context: {
        memory_compression: {
          origin_session_id: "session-123",
        },
        metadata: {
          workspace: tempDir,
        },
      },
      taskType: "memory.compression",
    }));
    const payload = JSON.parse(result.stdout) as Record<string, unknown>;
    const expectedCwd = await realpath(tempDir);
    const actualCwd = await realpath(String(payload.cwd));

    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(payload.allowed).toBe("visible");
    expect(payload.blocked).toBe("unset");
    expect(payload.task_id).toMatch(/^task-/);
    expect(payload.task_type).toBe("memory.compression");
    expect(payload.workspace).toBe(tempDir);
    expect(payload.context).toEqual({
      memory_compression: {
        origin_session_id: "session-123",
      },
      metadata: {
        workspace: tempDir,
      },
    });
    expect(actualCwd).toBe(expectedCwd);
  });

  test("worker-session dispatch metadata is exposed to the child process when provided", async () => {
    const tempDir = await createTempDir();
    const script = await createScript(
      tempDir,
      "inspect-session-env.sh",
      [
        "#!/bin/sh",
        "printf '{\"mode\":\"%s\",\"session_id\":\"%s\",\"event_id\":\"%s\",\"tool\":\"%s\",\"reason\":\"%s\"}' \\",
        "  \"${DATACORE_SESSION_DISPATCH_MODE-unset}\" \"${DATACORE_EXTERNAL_SESSION_ID-unset}\" \"${DATACORE_WORKER_SESSION_EVENT_ID-unset}\" \"${DATACORE_WORKER_TOOL-unset}\" \"${DATACORE_SESSION_FALLBACK_REASON-unset}\"",
        "",
      ].join("\n"),
    );

    const executor = new CliExecutor(createProfile([script]));
    const result = await executor.execute(createTask(), {
      externalSessionId: "session-123",
      mode: "resumed",
      sessionEventId: "event-123",
      tool: "codex",
    });

    const payload = JSON.parse(result.stdout) as Record<string, string>;
    expect(payload.mode).toBe("resumed");
    expect(payload.session_id).toBe("session-123");
    expect(payload.event_id).toBe("event-123");
    expect(payload.tool).toBe("codex");
    expect(payload.reason).toBe("unset");
  });

  test("timeout kills runaway child processes within the configured bound", async () => {
    const tempDir = await createTempDir();
    const script = await createScript(
      tempDir,
      "sleep-forever.sh",
      "#!/bin/sh\nwhile :; do :; done\n",
    );

    const executor = new CliExecutor(
      createProfile([script], {
        timeoutSeconds: 1,
      }),
    );

    const startedAt = Date.now();
    const result = await executor.execute(createTask());
    const elapsedMs = Date.now() - startedAt;

    expect(result.timedOut).toBe(true);
    expect(elapsedMs).toBeLessThan(3000);
  });

  test("max_parallelism serializes concurrent runs when the cap is one", async () => {
    const tempDir = await createTempDir();
    const script = await createScript(
      tempDir,
      "sleep-briefly.sh",
      "#!/bin/sh\nsleep 0.25\nprintf '%s' \"$DATACORE_TASK_ID\"\n",
    );

    const executor = new CliExecutor(
      createProfile([script], {
        maxParallelism: 1,
        timeoutSeconds: 5,
      }),
    );

    const firstTask = createTask({ taskId: "task-first" });
    const secondTask = createTask({ taskId: "task-second" });
    const startedAt = Date.now();

    const [first, second] = await Promise.all([
      executor.execute(firstTask),
      executor.execute(secondTask),
    ]);

    const elapsedMs = Date.now() - startedAt;

    expect(first.exitCode).toBe(0);
    expect(second.exitCode).toBe(0);
    expect(elapsedMs).toBeGreaterThanOrEqual(450);
    expect(executor.snapshot().activeRuns).toBe(0);
    expect(executor.snapshot().queuedRuns).toBe(0);
  });

  test("executor config rejects reviewer-isolation violations", async () => {
    const tempDir = await createTempDir();
    const configPath = join(tempDir, "executors.json");
    await writeFile(
      configPath,
      JSON.stringify(
        [
          {
            command: ["/bin/true"],
            env_allowlist: [],
            executor_id: "exec-implementation",
            max_parallelism: 1,
            mcp_tool_bundles: ["implementation_worker"],
            mode: "cli",
            phases: ["implementation"],
            retry_budget: 2,
            target_agent: "codex-worker@shared-agent",
            timeout_seconds: 30,
          },
          {
            command: ["/bin/true"],
            env_allowlist: [],
            executor_id: "exec-review",
            max_parallelism: 1,
            mcp_tool_bundles: ["implementation_worker"],
            mode: "cli",
            phases: ["review"],
            retry_budget: 2,
            target_agent: "codex-worker@shared-agent",
            timeout_seconds: 30,
          },
        ],
        null,
        2,
      ),
      "utf8",
    );

    expect(() => loadExecutorProfiles(configPath)).toThrow(
      /Review-phase executor .* cannot target the same agent as implementation-phase executor/,
    );
  });

  test("executor config requires worker_tool for resume_if_possible profiles", async () => {
    const tempDir = await createTempDir();
    const configPath = join(tempDir, "executors.json");
    await writeFile(
      configPath,
      JSON.stringify([
        {
          command: ["/bin/true"],
          env_allowlist: [],
          executor_id: "exec-resume",
          max_parallelism: 1,
          mcp_tool_bundles: ["implementation_worker"],
          mode: "cli",
          retry_budget: 1,
          session_policy: "resume_if_possible",
          target_agent: "codex",
          timeout_seconds: 30,
        },
      ]),
      "utf8",
    );

    expect(() => loadExecutorProfiles(configPath)).toThrow(
      /worker_tool.*required when "session_policy" is "resume_if_possible"/,
    );
  });

  test("executor config rejects unsupported MCP tool bundles", async () => {
    const tempDir = await createTempDir();
    const configPath = join(tempDir, "executors.json");
    await writeFile(
      configPath,
      JSON.stringify([
        {
          command: ["/bin/true"],
          env_allowlist: [],
          executor_id: "exec-unsupported-bundle",
          max_parallelism: 1,
          mcp_tool_bundles: ["frontdoor"],
          mode: "cli",
          retry_budget: 1,
          target_agent: "codex",
          timeout_seconds: 30,
        },
      ]),
      "utf8",
    );

    expect(() => loadExecutorProfiles(configPath)).toThrow(
      /mcp_tool_bundles.*unsupported bundle/,
    );
  });

  test("executor config rejects role-skill bundles that do not match target agent", async () => {
    const tempDir = await createTempDir();
    const configPath = join(tempDir, "executors.json");
    await writeFile(
      configPath,
      JSON.stringify([
        {
          command: ["/bin/true"],
          env_allowlist: [],
          executor_id: "exec-mismatched-bundle",
          max_parallelism: 1,
          mcp_tool_bundles: ["review_worker"],
          mode: "cli",
          retry_budget: 1,
          target_agent: "codex-worker@gpt-6-luna",
          timeout_seconds: 30,
        },
      ]),
      "utf8",
    );

    expect(() => loadExecutorProfiles(configPath)).toThrow(
      /declares mcp_tool_bundles \[review_worker\].*expected to have \[implementation_worker\]/,
    );
  });
});
