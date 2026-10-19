import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseProjectWorkspaces } from "@datacore/workspace-tooling/project-workspaces";
import { buildCodexWorkerCommand as codexWorkerCommand } from "../src/workers/cli-commands";
import { buildDispatchCommand } from "../src/workers/launch";
import { workspaceForProject } from "../src/dispatch/workspace";
import { createBridgeTestFixtures } from "./bridge-test-fixtures";

const bridgeFixtures = createBridgeTestFixtures();
afterEach(bridgeFixtures.cleanup);
const { makeConfig, makeTempDir, withTempEnv, writeExecutable } = bridgeFixtures;

describe("project workspace and new-repository dispatch", () => {
  test("parses project workspace mapping without project-specific assumptions", () => {
    const workspaces = parseProjectWorkspaces(JSON.stringify({
      "Project-A": "~/project-a",
      "Project B": "/tmp/project-b",
    }));

    expect(workspaces["Project-A"]).toContain("/project-a");
    expect(workspaces["Project B"]).toBe("/tmp/project-b");
  });

  test("selects only the exact mapped project workspace", () => {
    const bundleRoot = makeTempDir();
    const projectRoot = makeTempDir();
    const config = makeConfig({
      cliWorkerRoot: bundleRoot,
      projectWorkspaces: {
        "Project-A": projectRoot,
      },
    });

    expect(workspaceForProject("Project-A", config)).toBe(projectRoot);
    expect(() => workspaceForProject("Project-B", config)).toThrow("No worker workspace configured for project");
    expect(() => workspaceForProject("Project-B", makeConfig({ cliWorkerRoot: bundleRoot }))).toThrow("No worker workspace configured for project");
  });

  test("honors explicit dispatch workspace before exact project mapping", () => {
    const bundleRoot = makeTempDir();
    const projectRoot = makeTempDir();
    const explicitRoot = makeTempDir();
    const config = makeConfig({
      cliWorkerRoot: bundleRoot,
      projectWorkspaces: {
        "Project-A": projectRoot,
      },
    });

    expect(workspaceForProject("Project-A", config, explicitRoot)).toBe(explicitRoot);
  });

  test("rejects configured project workspace paths that do not exist", () => {
    const config = makeConfig({
      projectWorkspaces: {
        "Project-A": join(makeTempDir(), "missing"),
      },
    });

    expect(() => workspaceForProject("Project-A", config)).toThrow("Worker workspace does not exist");
  });

  test("resolves relative dispatch workspaces against the project mapping", () => {
    const projectRoot = makeTempDir();
    const childRoot = join(projectRoot, "child-repo");
    mkdirSync(childRoot);
    const config = makeConfig({ projectWorkspaces: { "Project-A": projectRoot } });

    expect(workspaceForProject("Project-A", config, ".")).toBe(projectRoot);
    expect(workspaceForProject("Project-A", config, "child-repo")).toBe(childRoot);
    expect(() => workspaceForProject("Project-B", config, ".")).toThrow("No worker workspace configured for project");
    expect(() => workspaceForProject("Project-A", config, "missing")).toThrow("Worker workspace does not exist");
  });

  test("rejects dispatch payloads without an explicit project", () => {
    expect(() => buildDispatchCommand(
      {
        agent_id: "claude-review@opus",
        summary: "Review the work",
        task_id: "review-001",
        task_type: "review",
      },
      makeConfig(),
    )).toThrow("project is required");
  });

  test("rejects new-repo dispatch without explicit workspace intent", () => {
    expect(() => buildDispatchCommand(
      {
        agent_id: "unknown@worker",
        project: "Project-A",
        summary: "Create the app",
        task_id: "new-repo-001",
        task_type: "workspace.new_repo",
      },
      makeConfig(),
    )).toThrow("workspace_intent is incomplete for workspace.new_repo");
  });

  test("rejects new-repo dispatch inside forbidden control-plane paths", () => {
    const controlPlane = makeTempDir();

    expect(() => buildDispatchCommand(
      {
        agent_id: "unknown@worker",
        project: "Project-A",
        summary: "Create the app",
        task_id: "new-repo-001",
        task_type: "workspace.new_repo",
        workspace_intent: {
          forbiddenPaths: [controlPlane],
          kind: "new_repo",
          targetGithubRepo: "owner/tiny-demo",
          targetRepoPath: join(controlPlane, ".tmp", "projects", "tiny-demo"),
        },
      },
      makeConfig(),
    )).toThrow("workspace_intent.target_repo_path must not be inside workspace_intent.forbidden_paths");
  });

  test("new-repo prompt carries the declared target and forbidden paths", () => {
    const parent = makeTempDir();
    const controlPlane = makeTempDir();
    const targetRepoPath = join(parent, "tiny-demo");
    const [command] = buildDispatchCommand(
      {
        agent_id: "unknown@worker",
        project: "Project-A",
        summary: "Create the app",
        task_id: "new-repo-001",
        task_type: "workspace.new_repo",
        workspace_intent: {
          forbiddenPaths: [controlPlane],
          kind: "new_repo",
          targetGithubRepo: "owner/tiny-demo",
          targetRepoPath,
        },
      },
      makeConfig(),
    );

    const prompt = command[command.length - 1];
    expect(prompt).toContain("WORKSPACE_INTENT:");
    expect(prompt).toContain(`"target_repo_path":"${targetRepoPath}"`);
    expect(prompt).toContain('"target_github_repo":"owner/tiny-demo"');
    expect(prompt).toContain(`"forbidden_paths":["${controlPlane}"]`);
  });

  // Regression: install-bug #4 (2026-06-01). The bridge's
  // validateNewRepoWorkspaceIntent treats a target directory as
  // "non-empty" the moment readdirSync returns even a single entry.
  // macOS Finder drops .DS_Store into every directory it observes,
  // so the human-friendly path "make an empty folder in Finder, then
  // dispatch a workspace.new_repo task into it" failed with
  // "workspace_intent.target_repo_path must be absent or empty for
  // new-repo work" — ate a whole install debug session before the
  // root cause was identified.
  //
  // The fix filters OS_METADATA_FILENAMES (.DS_Store, .localized,
  // Thumbs.db, Desktop.ini) out of the empty-check. These files are
  // not project state; they are created automatically by the file
  // manager / indexer and are explicitly safe to ignore.
  test("new-repo dispatch tolerates OS metadata files in the target directory (.DS_Store, .localized)", () => {
    const parent = makeTempDir();
    const controlPlane = makeTempDir();
    const targetRepoPath = join(parent, "tiny-demo");
    mkdirSync(targetRepoPath);
    // macOS Finder drops these the moment the directory is opened.
    writeFileSync(join(targetRepoPath, ".DS_Store"), "Mac OS X metadata");
    writeFileSync(join(targetRepoPath, ".localized"), "");

    // Should NOT throw — these are not project state.
    expect(() => buildDispatchCommand(
      {
        agent_id: "unknown@worker",
        project: "Project-A",
        summary: "Create the app",
        task_id: "new-repo-001",
        task_type: "workspace.new_repo",
        workspace_intent: {
          forbiddenPaths: [controlPlane],
          kind: "new_repo",
          targetGithubRepo: "owner/tiny-demo",
          targetRepoPath,
        },
      },
      makeConfig(),
    )).not.toThrow();
  });

  test("new-repo dispatch still rejects target directories that contain real project state", () => {
    const parent = makeTempDir();
    const controlPlane = makeTempDir();
    const targetRepoPath = join(parent, "tiny-demo");
    mkdirSync(targetRepoPath);
    // OS metadata alongside actual project state.
    writeFileSync(join(targetRepoPath, ".DS_Store"), "Mac OS X metadata");
    writeFileSync(join(targetRepoPath, "README.md"), "# existing project");

    expect(() => buildDispatchCommand(
      {
        agent_id: "unknown@worker",
        project: "Project-A",
        summary: "Create the app",
        task_id: "new-repo-001",
        task_type: "workspace.new_repo",
        workspace_intent: {
          forbiddenPaths: [controlPlane],
          kind: "new_repo",
          targetGithubRepo: "owner/tiny-demo",
          targetRepoPath,
        },
      },
      makeConfig(),
    )).toThrow("workspace_intent.target_repo_path must be absent or contain only OS metadata");
  });

  test("the error message for non-empty new-repo targets names the offending files (not just the path)", () => {
    const parent = makeTempDir();
    const controlPlane = makeTempDir();
    const targetRepoPath = join(parent, "tiny-demo");
    mkdirSync(targetRepoPath);
    writeFileSync(join(targetRepoPath, "package.json"), "{}");
    writeFileSync(join(targetRepoPath, "README.md"), "# existing");

    expect(() => buildDispatchCommand(
      {
        agent_id: "unknown@worker",
        project: "Project-A",
        summary: "Create the app",
        task_id: "new-repo-001",
        task_type: "workspace.new_repo",
        workspace_intent: {
          forbiddenPaths: [controlPlane],
          kind: "new_repo",
          targetGithubRepo: "owner/tiny-demo",
          targetRepoPath,
        },
      },
      makeConfig(),
    )).toThrow(/found project state: .*(package\.json|README\.md)/);
  });
});
