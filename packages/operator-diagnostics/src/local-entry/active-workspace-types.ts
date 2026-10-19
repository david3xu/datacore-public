// Share candidate and result shapes across active-workspace discovery helpers.
import type { CapturedCommandResult } from "../process.ts";

/** Per-candidate disposition. */
export type ActiveWorkspaceCandidateStatus =
  /** A workspace port and compose-project label point at the same directory. */
  | "matched"
  /** A workspace port matches, but the compose-project label is absent or different. */
  | "matched-port-only"
  /** The port and compose-project label match different workspace directories. */
  | "matched-disagreement"
  /** The container publishes a port that no workspace declares. */
  | "unmatched-orphan";

export interface ActiveWorkspaceCandidate {
  readonly containerName: string;
  readonly composeProject: string | null;
  readonly hostPort: string;
  readonly imageId: string;
  readonly portMatchedWorkspace: string | null;
  readonly ambiguousPortMatchedWorkspaces: readonly string[];
  readonly composeLabelMatchedWorkspace: string | null;
  readonly status: ActiveWorkspaceCandidateStatus;
}

export type DiscoverActiveWorkspacesStatus = "ok" | "no-docker" | "no-running-runtime";

export interface UnreadableWorkspaceEntry {
  readonly path: string;
  readonly reason: string;
}

export interface DiscoverActiveWorkspacesResult {
  readonly status: DiscoverActiveWorkspacesStatus;
  readonly workspacesRoot: string;
  readonly candidates: readonly ActiveWorkspaceCandidate[];
  readonly unreadableWorkspaces: readonly UnreadableWorkspaceEntry[];
  readonly diagnostic: string;
}

type ActiveWorkspaceCommandRunner = (cmd: readonly string[]) => CapturedCommandResult;

export interface DiscoverActiveWorkspacesOptions {
  /** Override the workspaces root (default: `<homeDir>/.datacore-local/compose-workspaces`). */
  readonly workspacesRoot?: string;
  /** Override the home directory (default: `process.env.HOME`). */
  readonly homeDir?: string;
  /** Override the command runner (default: `Bun.spawnSync`). Tests inject a mock. */
  readonly runner?: ActiveWorkspaceCommandRunner;
}

export interface ActiveWorkspaceSelection {
  readonly selectedWorkspace: string;
  readonly runtimeContainerName: string;
  readonly runtimeImageId: string;
  readonly hostPort: string;
  readonly composeProject: string | null;
  readonly workspacesRoot: string;
  readonly workspaceDir: string;
  readonly generatedDir: string;
  readonly tokenEnvPath: string;
  readonly runtimeBaseUrl: string;
  readonly runtimeMcpUrl: string;
  readonly runtimeReadyUrl: string;
}
