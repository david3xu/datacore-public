import { describe, expect, test } from "bun:test";

import {
  WORKSPACE_INTENT_CONTEXT_KEY,
  WORKSPACE_INTENT_KIND,
  WORKSPACE_INTENT_KINDS,
  WORKSPACE_INTENT_REQUIRED_TASK_TYPES,
  WORKSPACE_TASK_TYPE,
  isWorkspaceIntentKind,
  isWorkspaceIntentRequiredTaskType,
  missingWorkspaceIntentRequirements,
  readWorkspaceIntent,
  toWorkspaceIntentContext,
  workspaceIntentTargetViolatesForbiddenPaths,
} from "@datacore/lifecycle-vocabulary";

describe("@datacore/lifecycle-vocabulary workspace intent", () => {
  test("exports canonical workspace-intent values", () => {
    expect(WORKSPACE_INTENT_CONTEXT_KEY).toBe("workspace_intent");
    expect(WORKSPACE_INTENT_KINDS).toEqual([
      "existing_repo",
      "new_repo",
      "scratch_artifact",
    ]);
    expect(WORKSPACE_INTENT_KIND.newRepo).toBe("new_repo");
    expect(WORKSPACE_INTENT_REQUIRED_TASK_TYPES).toEqual(["workspace.new_repo"]);
    expect(WORKSPACE_TASK_TYPE.newRepo).toBe("workspace.new_repo");
  });

  test("workspace-intent guards accept only declared values", () => {
    expect(isWorkspaceIntentKind("new_repo")).toBe(true);
    expect(isWorkspaceIntentKind("source_tree")).toBe(false);
    expect(isWorkspaceIntentRequiredTaskType("workspace.new_repo")).toBe(true);
    expect(isWorkspaceIntentRequiredTaskType("implementation")).toBe(false);
  });

  test("normalizes workspace intent without defaulting missing fields", () => {
    const intent = readWorkspaceIntent({
      forbidden_paths: ["/repo/datacore-platform", ""],
      kind: "new_repo",
      target_github_repo: "owner/tiny-demo",
      target_repo_path: "/repo/tiny-demo",
      workspace_path: "/repo",
    });

    expect(intent).toEqual({
      forbiddenPaths: ["/repo/datacore-platform"],
      kind: "new_repo",
      targetGithubRepo: "owner/tiny-demo",
      targetRepoPath: "/repo/tiny-demo",
      workspacePath: "/repo",
    });
    expect(toWorkspaceIntentContext(intent!)).toEqual({
      forbidden_paths: ["/repo/datacore-platform"],
      kind: "new_repo",
      target_github_repo: "owner/tiny-demo",
      target_repo_path: "/repo/tiny-demo",
      workspace_path: "/repo",
    });
    expect(missingWorkspaceIntentRequirements(intent)).toEqual([]);
    expect(workspaceIntentTargetViolatesForbiddenPaths(intent)).toBe(false);
  });

  test("reports missing new-repo fields and forbidden target violations", () => {
    expect(missingWorkspaceIntentRequirements(undefined)).toEqual(["workspace_intent"]);
    expect(missingWorkspaceIntentRequirements({ kind: "new_repo" })).toEqual([
      "workspace_intent.target_repo_path",
      "workspace_intent.target_github_repo",
      "workspace_intent.forbidden_paths",
    ]);
    expect(readWorkspaceIntent({
      forbidden_paths: [" ", 42],
      kind: "new_repo",
      target_github_repo: 42,
      target_repo_path: " ",
    })).toEqual({ kind: "new_repo" });
    expect(workspaceIntentTargetViolatesForbiddenPaths({
      forbiddenPaths: ["/repo/datacore-platform"],
      kind: "new_repo",
      targetGithubRepo: "owner/tiny-demo",
      targetRepoPath: "/repo/datacore-platform/.tmp/projects/tiny-demo",
    })).toBe(true);
  });

  test("workspace-intent vocabularies remain immutable", () => {
    expect(Object.isFrozen(WORKSPACE_INTENT_KINDS)).toBe(true);
    expect(Object.isFrozen(WORKSPACE_INTENT_REQUIRED_TASK_TYPES)).toBe(true);
  });
});
