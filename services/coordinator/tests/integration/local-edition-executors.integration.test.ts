import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";

import { loadExecutorProfiles } from "../../src/executor/config.ts";
import type { CoordinatorTask } from "../../src/executor/contract.ts";
import { TaskRouter, RouteNotFoundError } from "../../src/router/service.ts";

// Path to the merged local-edition executor profile file shipped under
// services/coordinator/deploy/ai-team/. This test pins the contract that
// the file remains parseable and routes correctly for the canonical task
// shapes documented in the local-edition USER-GUIDE.
//
// Resolved relative to import.meta.dir so the test works regardless of
// the bun test runner's cwd. No hardcoded absolute paths.
const LOCAL_EDITION_PROFILE_PATH = resolve(
  import.meta.dir,
  "../../deploy/ai-team/executors.local-edition.example.json",
);

function makeTask(overrides: Partial<CoordinatorTask> = {}): CoordinatorTask {
  // Test fixture only — random suffixes prevent any cross-test coupling.
  return {
    project: "test-project-default",
    summary: "fixture summary",
    taskId: `task-${randomUUID().slice(0, 8)}`,
    ...overrides,
  };
}

describe("local-edition merged executor profile", () => {
  test("loads cleanly with the expected number of unique profiles", () => {
    const profiles = loadExecutorProfiles(LOCAL_EDITION_PROFILE_PATH);

    // This Local Edition fixture intentionally contains 5 system entries and
    // the 6 Claude Code default-profile entries. It is a checked-in example,
    // not a projection of the full hosted Codex/AgY worker catalog.
    expect(profiles.length).toBe(11);

    const ids = new Set(profiles.map((p) => p.executorId));
    expect(ids.size).toBe(profiles.length);
  });

  test("every host-bridge profile has no projects filter so they match any project", () => {
    const profiles = loadExecutorProfiles(LOCAL_EDITION_PROFILE_PATH);

    // Host-bridge profiles are the profiles whose command invokes the
    // host-bridge adapter. Their routing contract is that they do NOT carry
    // a projects filter, so they match any project (which is the canonical
    // USER-GUIDE expectation: a user can run codex against any project they
    // choose). Composition: 3 claude-worker + 3 claude-review + 1
    // lifecycle-operator = 7.
    const hostBridgeProfiles = profiles.filter((p) =>
      p.command.some((part) => part.includes("dispatch-via-host-bridge.sh")),
    );
    expect(hostBridgeProfiles.length).toBe(7);

    for (const profile of hostBridgeProfiles) {
      expect(profile.projects ?? []).toEqual([]);
    }
  });

  test("routes the default Claude Code reviewer to the matching host-bridge profile", () => {
    const profiles = loadExecutorProfiles(LOCAL_EDITION_PROFILE_PATH);
    const router = new TaskRouter(profiles);

    const matched = router.routeTask(
      makeTask({
        assignedTo: "claude-review@opus",
        phase: "review",
        project: "test-project-default",
      }),
    );

    expect(matched.executorId).toBe("claude-review-opus");
    expect(matched.targetAgent).toBe("claude-review@opus");
    expect(matched.mcpToolBundles).toEqual(["review_worker"]);
  });

  test("routes Claude Code lifecycle-operator tasks to the matching host-bridge profile", () => {
    const profiles = loadExecutorProfiles(LOCAL_EDITION_PROFILE_PATH);
    const router = new TaskRouter(profiles);

    const matched = router.routeTask(
      makeTask({
        assignedTo: "claude-code-lifecycle-operator-local-20260514",
        context: { required_mcp_tool_bundle: "lifecycle_operator" },
        phase: "review",
        project: "test-project-default",
      }),
    );

    expect(matched.executorId).toBe("claude-code-lifecycle-operator");
    expect(matched.targetAgent).toBe("claude-code-lifecycle-operator-local-20260514");
    expect(matched.mcpToolBundles).toEqual(["lifecycle_operator"]);
  });

  test("routes a review task to the matching profile across all 3 Claude Code models", () => {
    // claude-review carries `phases: ["review"]` per AI_WORKER_CATALOG. It is a
    // separate identity from claude-worker rather than the same agent gaining a
    // phase, because assertReviewerIsolation rejects a review profile that
    // targets the same agent as an implementation profile.
    const profiles = loadExecutorProfiles(LOCAL_EDITION_PROFILE_PATH);
    const router = new TaskRouter(profiles);

    const reviewAgentExpectations = [
      { agent: "claude-review@opus", executorId: "claude-review-opus" },
      { agent: "claude-review@sonnet", executorId: "claude-review-sonnet" },
      { agent: "claude-review@haiku", executorId: "claude-review-haiku" },
    ] as const;

    for (const { agent, executorId } of reviewAgentExpectations) {
      const matched = router.routeTask(
        makeTask({
          assignedTo: agent,
          phase: "review",
          project: "test-project-default",
        }),
      );
      expect(matched.executorId).toBe(executorId);
      expect(matched.targetAgent).toBe(agent);
    }
  });

  test("auto-routes an unassigned review task to the is_default reviewer (Gap-10)", () => {
    const profiles = loadExecutorProfiles(LOCAL_EDITION_PROFILE_PATH);
    const router = new TaskRouter(profiles);

    // No assignedTo and no executor_profile_id: this previously tied across
    // every review-phase profile and the Coordinator escalated with
    // executor_profile_too_many_match. The is_default marker on
    // claude-review-opus disambiguates the tie automatically.
    const matched = router.routeTask(
      makeTask({ phase: "review", project: "test-project-default" }),
    );

    expect(matched.executorId).toBe("claude-review-opus");
    expect(matched.mcpToolBundles).toEqual(["review_worker"]);
  });

  test("routes an implementation agent task in any project to the matching host-bridge profile", () => {
    const profiles = loadExecutorProfiles(LOCAL_EDITION_PROFILE_PATH);
    const router = new TaskRouter(profiles);

    // The canonical USER-GUIDE workflow: a task is assigned to a worker
    // identity, and the router must find its profile regardless of which
    // project the task lives in.
    const codexAgent = "claude-worker@opus";
    const projectsToTry = [
      "test-project-default",
      "test-project-alpha",
      "another-test-project",
    ];

    for (const project of projectsToTry) {
      const matched = router.routeTask(
        makeTask({ assignedTo: codexAgent, project }),
      );
      expect(matched.targetAgent).toBe(codexAgent);
      expect(matched.mcpToolBundles).toEqual(["implementation_worker"]);
    }
  });

  test("routes a Claude Code worker task to the matching host-bridge profile", () => {
    // claude-worker is the native Claude Code implementation surface: the
    // `claude` CLI on Anthropic auth, not the claude wrapper. It uses the
    // implementation_worker tool bundle and phases [implementation, rework] per
    // AI_WORKER_CATALOG. This pins routability across all 3 CLI model aliases.
    const profiles = loadExecutorProfiles(LOCAL_EDITION_PROFILE_PATH);
    const router = new TaskRouter(profiles);

    const claudeAgentExpectations = [
      { agent: "claude-worker@opus", executorId: "claude-worker-opus" },
      { agent: "claude-worker@sonnet", executorId: "claude-worker-sonnet" },
      { agent: "claude-worker@haiku", executorId: "claude-worker-haiku" },
    ] as const;

    for (const { agent, executorId } of claudeAgentExpectations) {
      const matched = router.routeTask(
        makeTask({
          assignedTo: agent,
          phase: "implementation",
          project: "test-project-default",
        }),
      );
      expect(matched.executorId).toBe(executorId);
      expect(matched.targetAgent).toBe(agent);
      expect(matched.mcpToolBundles).toEqual(["implementation_worker"]);
    }
  });

  test("routes the local auto-workflow coordinator proof without host bridge", () => {
    const profiles = loadExecutorProfiles(LOCAL_EDITION_PROFILE_PATH);
    const router = new TaskRouter(profiles);

    const matched = router.routeTask(
      makeTask({
        assignedTo: "claude-worker@opus",
        project: "datacore-platform",
        taskType: "auto-workflow.coordinator-proof",
      }),
    );

    expect(matched.executorId).toBe("local-auto-workflow-coordinator-proof");
    expect(matched.targetAgent).toBe("claude-worker@opus");
    expect(matched.command).toEqual([
      "/bin/sh",
      "/opt/datacore-platform/deploy/workers/compose/complete-task.sh",
    ]);
  });

  test("routes quickstart profile agents without pinning a project in the profile", () => {
    const profiles = loadExecutorProfiles(LOCAL_EDITION_PROFILE_PATH);
    const router = new TaskRouter(profiles);

    const quickstartAgent = "worker-main";

    const matched = router.routeTask(
      makeTask({ assignedTo: quickstartAgent, project: "operator-selected-project" }),
    );
    expect(matched.targetAgent).toBe(quickstartAgent);
    expect(matched.projects).toBeUndefined();
  });

  test("rejects an unknown agent with RouteNotFoundError", () => {
    const profiles = loadExecutorProfiles(LOCAL_EDITION_PROFILE_PATH);
    const router = new TaskRouter(profiles);

    expect(() =>
      router.routeTask(
        makeTask({
          assignedTo: "agent-that-does-not-exist",
          project: "test-project-default",
        }),
      ),
    ).toThrow(RouteNotFoundError);
  });

  test("every profile has the cli mode and a non-empty command array", () => {
    const profiles = loadExecutorProfiles(LOCAL_EDITION_PROFILE_PATH);

    // Sanity contract: every profile in the merged file is invokable
    // via the CLI executor. If a future contributor adds a non-cli
    // profile here, this test fails loudly so the right home is chosen
    // for it.
    for (const profile of profiles) {
      expect(profile.mode).toBe("cli");
      expect(profile.command.length).toBeGreaterThan(0);
    }
  });
});
