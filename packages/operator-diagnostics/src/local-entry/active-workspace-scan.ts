// Discover and classify local Compose workspaces from their files.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { parseShellEnvText } from "@datacore/workspace-tooling/env-file";

import { WORKSPACE_DECLARED_RUNTIME_HOST_PORT_VAR } from "./active-workspace-constants";
import type {
  ActiveWorkspaceCandidateStatus,
  UnreadableWorkspaceEntry,
} from "./active-workspace-types.ts";

// docker-compose fixes this filename; it is not a Datacore setting.
const COMPOSE_WORKSPACE_ENV_FILENAME = ".env";

export interface WorkspaceEntry {
  readonly dirName: string;
  readonly absolutePath: string;
  readonly declaredHostPort: string | null;
  readonly declaredRuntimeImage: string | null;
}

interface WorkspaceScan {
  readonly entries: readonly WorkspaceEntry[];
  readonly unreadable: readonly UnreadableWorkspaceEntry[];
}

export function readWorkspaceDirectories(workspacesRoot: string): WorkspaceScan {
  const entries: WorkspaceEntry[] = [];
  const unreadable: UnreadableWorkspaceEntry[] = [];

  if (!existsSync(workspacesRoot)) return { entries, unreadable };

  let dirNames: string[];
  try {
    dirNames = readdirSync(workspacesRoot).sort();
  } catch (error) {
    unreadable.push({ path: workspacesRoot, reason: errorMessage(error) });
    return { entries, unreadable };
  }

  for (const dirName of dirNames) {
    const absolutePath = join(workspacesRoot, dirName);
    try {
      if (!statSync(absolutePath).isDirectory()) continue;
    } catch {
      // Broken symlink or unreadable entry — skip silently; workspace listing
      // is best-effort.
      continue;
    }

    const envPath = join(absolutePath, COMPOSE_WORKSPACE_ENV_FILENAME);
    if (!existsSync(envPath)) continue; // A workspace without .env is not a candidate.
    try {
      const values = parseShellEnvText(readFileSync(envPath, "utf8"));
      entries.push({
        dirName,
        absolutePath,
        declaredHostPort: values[WORKSPACE_DECLARED_RUNTIME_HOST_PORT_VAR] ?? null,
        declaredRuntimeImage: values.DATACORE_RUNTIME_IMAGE ?? null,
      });
    } catch (error) {
      unreadable.push({ path: envPath, reason: errorMessage(error) });
    }
  }

  return { entries, unreadable };
}

interface ClassificationInput {
  readonly hostPort: string;
  readonly containerImage: string;
  readonly composeProject: string | null;
  readonly workspacesByPort: ReadonlyMap<string, readonly WorkspaceEntry[]>;
  readonly workspaceDirNames: ReadonlySet<string>;
}

interface Classification {
  readonly status: ActiveWorkspaceCandidateStatus;
  readonly portMatchedWorkspace: string | null;
  readonly ambiguousPortMatchedWorkspaces: readonly string[];
  readonly composeLabelMatchedWorkspace: string | null;
}

export function classifyCandidate(input: ClassificationInput): Classification {
  const portMatches = input.workspacesByPort.get(input.hostPort) ?? [];
  let portMatchedWorkspace: string | null = null;
  if (portMatches.length === 1) {
    portMatchedWorkspace = portMatches[0].dirName;
  } else if (portMatches.length > 1) {
    let labelMatch: string | null = null;
    let imageMatch: string | null = null;
    let imageMatchCount = 0;
    for (const match of portMatches) {
      if (input.composeProject && !labelMatch && match.dirName === input.composeProject) {
        labelMatch = match.dirName;
      }
      if (match.declaredRuntimeImage === input.containerImage) {
        imageMatch = match.dirName;
        imageMatchCount += 1;
      }
    }
    portMatchedWorkspace = labelMatch ?? (imageMatchCount === 1 ? imageMatch : null);
  }
  const ambiguousPortMatchedWorkspaces =
    portMatches.length > 1 && !portMatchedWorkspace ? [...portMatches].map((match) => match.dirName).sort() : [];
  const composeLabelMatchedWorkspace =
    input.composeProject && input.workspaceDirNames.has(input.composeProject) ? input.composeProject : null;

  let status: ActiveWorkspaceCandidateStatus;
  if (!portMatchedWorkspace && !composeLabelMatchedWorkspace) {
    status = "unmatched-orphan";
  } else if (portMatchedWorkspace && composeLabelMatchedWorkspace) {
    status = portMatchedWorkspace === composeLabelMatchedWorkspace ? "matched" : "matched-disagreement";
  } else {
    status = "matched-port-only";
  }
  return { status, portMatchedWorkspace, ambiguousPortMatchedWorkspaces, composeLabelMatchedWorkspace };
}

export function pickHostPort(
  publishedPorts: readonly string[],
  workspacesByPort: ReadonlyMap<string, readonly WorkspaceEntry[]>,
): string | null {
  if (publishedPorts.length === 0) return null;
  // Prefer a declared workspace port, then the smallest published port.
  let declaredPort: string | undefined;
  let smallestPort: string | undefined;
  for (const port of publishedPorts) {
    if (declaredPort === undefined && workspacesByPort.has(port)) declaredPort = port;
    if (smallestPort === undefined || Number(port) < Number(smallestPort)) {
      smallestPort = port;
    }
  }
  return declaredPort ?? smallestPort ?? null;
}
