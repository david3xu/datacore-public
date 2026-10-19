import { runCapturedCommand } from "../process.ts";
import {
  dockerPsArgs,
  extractPublishedHostPorts,
  isDockerDaemonError,
  parseDockerPsRows,
} from "./active-workspace-docker.ts";
import {
  classifyCandidate,
  pickHostPort,
  readWorkspaceDirectories,
  type WorkspaceEntry,
} from "./active-workspace-scan.ts";
import { compareCandidateStatus } from "./active-workspace-selection.ts";
import type {
  ActiveWorkspaceCandidate,
  DiscoverActiveWorkspacesOptions,
  DiscoverActiveWorkspacesResult,
} from "./active-workspace-types.ts";
import { RUNTIME_SERVICE_NAME } from "./constants";
import { COMPOSE_SERVICE_LABEL, defaultComposeWorkspacesRoot } from "./active-workspace-constants";

/**
 * Discover compose workspaces whose declared Runtime host port is bound by
 * a currently-running runtime container. Pure with respect to its
 * `runner` and `workspacesRoot` inputs; tests inject mocks for both.
 *
 * Edge cases handled explicitly (helper-decided policy, not caller-deferred):
 *  1. Docker not running → `status: "no-docker"` with stderr-derived diagnostic.
 *  2. Two CONTAINERS binding the same host port (defensive — docker normally
 *     prevents this, but startup races and stale containers can produce it):
 *     all matching containers are returned as separate candidates, sorted
 *     most-recently-started first. The convention is that consumers reading
 *     the list MAY treat `candidates[0]` as the "active" container; older
 *     entries with the same `hostPort` are stale duplicates, surfaced rather
 *     than hidden.
 *     Two WORKSPACES declaring the same host port (different defensive case):
 *     prefer the matching compose-project label, then a unique declared image
 *     match. If neither disambiguates them, surface the ambiguity rather than
 *     silently selecting by insertion order.
 *  3. Workspace .env unreadable → recorded in `unreadableWorkspaces`, scan
 *     continues for other workspaces.
 *  4. No matching workspace → candidate status `unmatched-orphan` (distinct
 *     from `status: "no-running-runtime"` which means no candidates at all).
 *  5. Container with no published host ports (stopped/exposed-only) →
 *     filtered out before classification; if all candidates filter out,
 *     `status: "no-running-runtime"` with a stopped-or-exposed-only diagnostic.
 */
export function discoverActiveWorkspaces(opts: DiscoverActiveWorkspacesOptions = {}): DiscoverActiveWorkspacesResult {
  const homeDir = opts.homeDir ?? process.env.HOME ?? "";
  const workspacesRoot = opts.workspacesRoot ?? defaultComposeWorkspacesRoot(homeDir);
  const runner = opts.runner ?? runCapturedCommand;

  const dockerResult = runner(dockerPsArgs());

  if (dockerResult.exitCode !== 0) {
    const stderr = dockerResult.stderr.trim();
    const diagnostic = isDockerDaemonError(dockerResult.stderr)
      ? `Docker daemon is not reachable: ${stderr || "(no stderr)"}`
      : `docker ps failed (exit ${dockerResult.exitCode}): ${stderr || dockerResult.stdout.trim() || "(no output)"}`;
    return {
      status: "no-docker",
      workspacesRoot,
      candidates: [],
      unreadableWorkspaces: [],
      diagnostic,
    };
  }

  const rawRows = parseDockerPsRows(dockerResult.stdout);
  if (rawRows.length === 0) {
    return {
      status: "no-running-runtime",
      workspacesRoot,
      candidates: [],
      unreadableWorkspaces: [],
      diagnostic: `No containers with label ${COMPOSE_SERVICE_LABEL}=${RUNTIME_SERVICE_NAME} are currently running.`,
    };
  }

  const { entries: workspaceEntries, unreadable: unreadableWorkspaces } = readWorkspaceDirectories(workspacesRoot);

  const workspacesByPort = new Map<string, WorkspaceEntry[]>();
  const workspaceDirNames = new Set<string>();
  for (const entry of workspaceEntries) {
    workspaceDirNames.add(entry.dirName);
    if (entry.declaredHostPort) {
      const existing = workspacesByPort.get(entry.declaredHostPort) ?? [];
      existing.push(entry);
      workspacesByPort.set(entry.declaredHostPort, existing);
    }
  }

  const candidates: ActiveWorkspaceCandidate[] = [];
  const sortedRows = rawRows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const row of sortedRows) {
    if (!row.name.includes("runtime")) {
      continue;
    }
    const publishedPorts = extractPublishedHostPorts(row.ports);
    const hostPort = pickHostPort(publishedPorts, workspacesByPort);
    if (!hostPort) {
      // Container has no published host ports — runtime can't be reached on the
      // host network, so it cannot be an active workspace candidate.
      continue;
    }
    const composeProject = row.composeProject || null;
    const classification = classifyCandidate({
      hostPort,
      containerImage: row.image,
      composeProject,
      workspacesByPort,
      workspaceDirNames,
    });
    candidates.push({
      containerName: row.name,
      composeProject,
      hostPort,
      imageId: row.image,
      portMatchedWorkspace: classification.portMatchedWorkspace,
      ambiguousPortMatchedWorkspaces: classification.ambiguousPortMatchedWorkspaces,
      composeLabelMatchedWorkspace: classification.composeLabelMatchedWorkspace,
      status: classification.status,
    });
  }

  if (candidates.length === 0) {
    return {
      status: "no-running-runtime",
      workspacesRoot,
      candidates: [],
      unreadableWorkspaces,
      diagnostic: "Runtime containers exist but none have published host ports (all may be stopped or exposed-only).",
    };
  }

  // Rows entered in descending creation time; stable sorting by status keeps
  // that order within each status group, including ties.
  candidates.sort((left, right) => compareCandidateStatus(left.status, right.status));

  return {
    status: "ok",
    workspacesRoot,
    candidates,
    unreadableWorkspaces,
    diagnostic: `Found ${candidates.length} runtime container(s) with published host ports.`,
  };
}
