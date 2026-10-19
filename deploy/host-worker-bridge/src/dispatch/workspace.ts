// Resolves dispatch workspaces and validates new-repository targets.
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import {
  isWorkspaceIntentRequiredTaskType,
  missingWorkspaceIntentRequirements,
  WORKSPACE_INTENT_KIND,
  workspaceIntentTargetViolatesForbiddenPaths,
  type WorkspaceIntent,
} from "@datacore/lifecycle-vocabulary";
import { expandHomePath } from "@datacore/workspace-tooling/paths";
import type { DispatchPayload } from "./types";

interface WorkspaceConfig {
  readonly projectWorkspaces: Readonly<Record<string, string>>;
}

const OS_METADATA_FILENAMES: ReadonlySet<string> = new Set([
  ".DS_Store",
  ".localized",
  "Thumbs.db",
  "Desktop.ini",
]);

function listProjectStateEntries(directoryPath: string): readonly string[] {
  return readdirSync(directoryPath).filter((entry) => !OS_METADATA_FILENAMES.has(entry));
}

export function workspaceForProject(
  project: string,
  config: WorkspaceConfig,
  requestedWorkspace?: string,
): string {
  const normalizedProject = project.trim();
  const explicitWorkspace = requestedWorkspace?.trim() ? expandHomePath(requestedWorkspace.trim()) : undefined;
  const mappedWorkspace = normalizedProject ? config.projectWorkspaces[normalizedProject] : undefined;
  if (!mappedWorkspace && (!explicitWorkspace || !isAbsolute(explicitWorkspace))) {
    throw new Error(`No worker workspace configured for project: ${normalizedProject || "<empty>"}`);
  }
  // Relative dispatch paths resolve under the mapped project, never process cwd.
  const workspace = explicitWorkspace && isAbsolute(explicitWorkspace)
    ? explicitWorkspace
    : resolve(expandHomePath(mappedWorkspace!), explicitWorkspace || ".");
  if (!existsSync(workspace)) throw new Error(`Worker workspace does not exist: ${workspace}`);
  return workspace;
}

/** Retries may reuse a non-empty target; all other new-repository checks remain. */
export function validateNewRepoWorkspaceIntent(
  intent: WorkspaceIntent | undefined,
  options: { readonly allowExistingTarget?: boolean } = {},
): WorkspaceIntent {
  const missing = missingWorkspaceIntentRequirements(intent);
  if (missing.length > 0) {
    throw new Error(`workspace_intent is incomplete for workspace.new_repo: missing ${missing.join(", ")}`);
  }
  if (!intent || intent.kind !== WORKSPACE_INTENT_KIND.newRepo) {
    throw new Error("workspace_intent.kind must be new_repo for workspace.new_repo dispatch.");
  }
  if (workspaceIntentTargetViolatesForbiddenPaths(intent)) {
    throw new Error("workspace_intent.target_repo_path must not be inside workspace_intent.forbidden_paths.");
  }
  if (!intent.targetRepoPath || !isAbsolute(intent.targetRepoPath)) {
    throw new Error("workspace_intent.target_repo_path must be an absolute path.");
  }

  const targetRepoPath = intent.targetRepoPath;
  const targetParent = dirname(targetRepoPath);
  if (!existsSync(targetParent) || !statSync(targetParent).isDirectory()) {
    throw new Error(`workspace_intent target parent does not exist: ${targetParent}`);
  }
  if (existsSync(targetRepoPath)) {
    const stats = statSync(targetRepoPath);
    if (!stats.isDirectory()) {
      throw new Error(`workspace_intent.target_repo_path exists but is not a directory: ${targetRepoPath}`);
    }
    const projectStateEntries = listProjectStateEntries(targetRepoPath);
    if (projectStateEntries.length > 0 && !options.allowExistingTarget) {
      throw new Error(
        "workspace_intent.target_repo_path must be absent or contain only OS metadata for new-repo work; "
        + `found project state: ${projectStateEntries.slice(0, 5).join(", ")} `
        + `(path: ${targetRepoPath})`,
      );
    }
  }
  return intent;
}

export function workspaceForDispatch(
  project: string,
  payload: DispatchPayload,
  config: WorkspaceConfig,
): string {
  const allowExistingTarget = typeof payload.attempt === "number" && payload.attempt > 1;
  if (isWorkspaceIntentRequiredTaskType(payload.task_type)) {
    const intent = validateNewRepoWorkspaceIntent(payload.workspace_intent, { allowExistingTarget });
    const targetRepoPath = intent.targetRepoPath;
    if (!targetRepoPath) throw new Error("workspace_intent.target_repo_path is required.");
    return existsSync(targetRepoPath) ? targetRepoPath : dirname(targetRepoPath);
  }
  if (payload.workspace_intent?.kind === WORKSPACE_INTENT_KIND.newRepo) {
    validateNewRepoWorkspaceIntent(payload.workspace_intent, { allowExistingTarget });
  }
  return workspaceForProject(project, config, payload.workspace?.trim() || undefined);
}
