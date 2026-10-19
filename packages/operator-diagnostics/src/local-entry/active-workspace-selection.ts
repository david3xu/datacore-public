// Rank active-workspace candidates and build the selected workspace view.
import { join } from "node:path";
import { LOCAL_LOOPBACK_HOST } from "@datacore/workspace-tooling/loopback";

import { readyUrlForBaseUrl, runtimeMcpUrlForBaseUrl } from "../http/urls.ts";
import {
  TOKEN_ENV_FILENAME,
  WORKSPACE_GENERATED_DIRNAME,
} from "./constants";
import type {
  ActiveWorkspaceCandidateStatus,
  ActiveWorkspaceSelection,
  DiscoverActiveWorkspacesResult,
} from "./active-workspace-types.ts";

function candidateRank(status: ActiveWorkspaceCandidateStatus): number {
  switch (status) {
    case "matched":
      return 0;
    case "matched-port-only":
      return 1;
    case "matched-disagreement":
      return 2;
    case "unmatched-orphan":
      return 3;
  }
}

export function compareCandidateStatus(
  left: ActiveWorkspaceCandidateStatus,
  right: ActiveWorkspaceCandidateStatus,
): number {
  return candidateRank(left) - candidateRank(right);
}

export function selectActiveWorkspace(result: DiscoverActiveWorkspacesResult): ActiveWorkspaceSelection {
  if (result.status === "no-docker") {
    throw new Error(`No Docker daemon reachable: ${result.diagnostic}`);
  }
  if (result.status === "no-running-runtime") {
    throw new Error(`No running runtime container found at ${result.workspacesRoot}: ${result.diagnostic}`);
  }

  const candidate = result.candidates[0];
  if (!candidate) {
    throw new Error(`discoverActiveWorkspaces returned status="ok" but no candidates: ${result.diagnostic}`);
  }

  if (candidate.ambiguousPortMatchedWorkspaces.length > 0) {
    throw new Error(
      `Runtime container ${candidate.containerName} is running on host port ${candidate.hostPort}, but multiple workspace .env files declare that port: ` +
        `${candidate.ambiguousPortMatchedWorkspaces.join(", ")}. Set a matching compose project label or DATACORE_RUNTIME_IMAGE to disambiguate.`,
    );
  }

  const selectedWorkspace = candidate.portMatchedWorkspace ?? candidate.composeLabelMatchedWorkspace;
  if (!selectedWorkspace) {
    throw new Error(
      `Runtime container ${candidate.containerName} is running on host port ${candidate.hostPort} but no workspace .env under ` +
        `${result.workspacesRoot} declares that port (status=${candidate.status}).`,
    );
  }

  const runtimeBaseUrl = `http://${LOCAL_LOOPBACK_HOST}:${candidate.hostPort}`;
  const workspaceDir = join(result.workspacesRoot, selectedWorkspace);
  const generatedDir = join(workspaceDir, WORKSPACE_GENERATED_DIRNAME);
  return {
    selectedWorkspace,
    runtimeContainerName: candidate.containerName,
    runtimeImageId: candidate.imageId,
    hostPort: candidate.hostPort,
    composeProject: candidate.composeProject,
    workspacesRoot: result.workspacesRoot,
    workspaceDir,
    generatedDir,
    tokenEnvPath: join(generatedDir, TOKEN_ENV_FILENAME),
    runtimeBaseUrl,
    runtimeMcpUrl: runtimeMcpUrlForBaseUrl(runtimeBaseUrl),
    runtimeReadyUrl: readyUrlForBaseUrl(runtimeBaseUrl),
  };
}
