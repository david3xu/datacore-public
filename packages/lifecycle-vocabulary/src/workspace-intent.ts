import { isObjectRecord, readOptionalString, readOptionalStringArray } from "./value-readers.ts";
import { isOneOf } from "./string-membership.ts";

export const WORKSPACE_INTENT_CONTEXT_KEY = "workspace_intent";

export const WORKSPACE_INTENT_KIND = {
  existingRepo: "existing_repo",
  newRepo: "new_repo",
  scratchArtifact: "scratch_artifact",
} as const;

export const WORKSPACE_INTENT_KINDS = Object.freeze(
  Object.values(WORKSPACE_INTENT_KIND),
);

type WorkspaceIntentKind = (typeof WORKSPACE_INTENT_KINDS)[number];

export const WORKSPACE_TASK_TYPE = {
  newRepo: "workspace.new_repo",
} as const;

export const WORKSPACE_INTENT_REQUIRED_TASK_TYPES = Object.freeze([
  WORKSPACE_TASK_TYPE.newRepo,
] as const);

type WorkspaceIntentRequiredTaskType =
  (typeof WORKSPACE_INTENT_REQUIRED_TASK_TYPES)[number];

export interface WorkspaceIntent {
  readonly forbiddenPaths?: readonly string[];
  readonly kind: WorkspaceIntentKind;
  readonly targetGithubRepo?: string;
  readonly targetRepoPath?: string;
  readonly workspacePath?: string;
}

export function isWorkspaceIntentKind(value: string): value is WorkspaceIntentKind {
  return isOneOf(value, WORKSPACE_INTENT_KINDS);
}

export function isWorkspaceIntentRequiredTaskType(
  value: string | undefined,
): value is WorkspaceIntentRequiredTaskType {
  return value !== undefined && isOneOf(value, WORKSPACE_INTENT_REQUIRED_TASK_TYPES);
}

export function readWorkspaceIntent(value: unknown): WorkspaceIntent | undefined {
  if (!isObjectRecord(value)) return undefined;
  const record = value;
  const kind = readOptionalString(record.kind);
  if (!kind || !isWorkspaceIntentKind(kind)) {
    return undefined;
  }

  const forbiddenPaths = readOptionalStringArray(record.forbidden_paths);
  const targetGithubRepo = readOptionalString(record.target_github_repo);
  const targetRepoPath = readOptionalString(record.target_repo_path);
  const workspacePath = readOptionalString(record.workspace_path);

  return {
    ...(forbiddenPaths.length > 0 ? { forbiddenPaths } : {}),
    kind,
    ...(targetGithubRepo ? { targetGithubRepo } : {}),
    ...(targetRepoPath ? { targetRepoPath } : {}),
    ...(workspacePath ? { workspacePath } : {}),
  };
}

export function toWorkspaceIntentContext(
  intent: WorkspaceIntent,
): Record<string, unknown> {
  return {
    ...(intent.forbiddenPaths ? { forbidden_paths: [...intent.forbiddenPaths] } : {}),
    kind: intent.kind,
    ...(intent.targetGithubRepo ? { target_github_repo: intent.targetGithubRepo } : {}),
    ...(intent.targetRepoPath ? { target_repo_path: intent.targetRepoPath } : {}),
    ...(intent.workspacePath ? { workspace_path: intent.workspacePath } : {}),
  };
}

export function missingWorkspaceIntentRequirements(
  intent: WorkspaceIntent | undefined,
): readonly string[] {
  if (!intent) {
    return [WORKSPACE_INTENT_CONTEXT_KEY];
  }

  if (intent.kind !== WORKSPACE_INTENT_KIND.newRepo) {
    return [];
  }

  const missing: string[] = [];
  if (!intent.targetRepoPath) missing.push("workspace_intent.target_repo_path");
  if (!intent.targetGithubRepo) missing.push("workspace_intent.target_github_repo");
  if (!intent.forbiddenPaths || intent.forbiddenPaths.length === 0) {
    missing.push("workspace_intent.forbidden_paths");
  }
  return missing;
}

function normalizeWorkspacePathForCompare(value: string): string {
  return value.trim().replace(/\/+$/u, "");
}

export function workspaceIntentTargetViolatesForbiddenPaths(
  intent: WorkspaceIntent | undefined,
): boolean {
  if (!intent?.targetRepoPath || !intent.forbiddenPaths || intent.forbiddenPaths.length === 0) {
    return false;
  }
  const target = normalizeWorkspacePathForCompare(intent.targetRepoPath);
  return intent.forbiddenPaths.some((entry) => {
    const forbidden = normalizeWorkspacePathForCompare(entry);
    return target === forbidden || target.startsWith(`${forbidden}/`);
  });
}
