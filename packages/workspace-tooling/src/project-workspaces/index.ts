import { expandHomePath } from "../paths.ts";
import { isObjectRecord } from "@datacore/lifecycle-vocabulary";

export const PROJECT_WORKSPACE_MAPPING_ENV = "DATACORE_WORKER_PROJECT_WORKSPACES";

/**
 * Parses `DATACORE_WORKER_PROJECT_WORKSPACES` JSON. Matches the host-worker
 * bridge contract: a JSON object mapping Runtime project names to workspace
 * paths. Empty/unset env yields an empty map (fail-closed at dispatch time).
 */
export function parseProjectWorkspaces(
  value: string | undefined,
): Readonly<Record<string, string>> {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) {
    return {};
  }

  const parsed: unknown = JSON.parse(trimmed);
  if (!isObjectRecord(parsed)) {
    throw new Error(
      `${PROJECT_WORKSPACE_MAPPING_ENV} must be a JSON object mapping project names to workspace paths.`,
    );
  }

  const workspaces: Record<string, string> = {};
  for (const [rawProject, rawPath] of Object.entries(parsed)) {
    const project = rawProject.trim();
    if (!project) {
      continue;
    }
    if (typeof rawPath !== "string" || !rawPath.trim()) {
      throw new Error(
        `Workspace path for project ${JSON.stringify(project)} must be a non-empty string.`,
      );
    }
    workspaces[project] = expandHomePath(rawPath.trim());
  }
  return workspaces;
}

export function hasProjectWorkspaceMapping(
  project: string,
  map: Readonly<Record<string, string>>,
): boolean {
  const normalized = project.trim();
  if (!normalized) {
    return false;
  }
  const path = map[normalized];
  return typeof path === "string" && path.trim().length > 0;
}
