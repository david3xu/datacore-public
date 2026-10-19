import { join } from "node:path";

import { isJsonObject } from "@datacore/runtime-contracts/json";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { RUNTIME_MCP_TOOLS_ALL } from "@datacore/runtime-contracts/runtime-mcp";
import { LOCAL_LOOPBACK_HOST } from "@datacore/workspace-tooling/loopback";
import { fetchMcpInitializeVersion } from "../mcp/initialize.ts";
import { endpointRespondsOk } from "../http/probes.ts";
import { readyUrlForBaseUrl, runtimeMcpUrlForBaseUrl } from "../http/urls.ts";
import { discoverActiveWorkspaces } from "./active-workspace";
import { readJsonObject } from "../json.ts";
import type {
  StatusActiveWorkspaceCandidateSummary,
  StatusActiveWorkspacesSummary,
  StatusCurrentSourceStatus,
  StatusMcpSurfaceSummary,
  StatusRuntimeVersionSummary,
  StatusSignalStatus,
} from "./status-types";
import { WORKSPACE_DECLARED_RUNTIME_HOST_PORT_VAR } from "./active-workspace-constants";
import { discoverFrontDoorCredentials } from "./discover-front-door-credentials";
import { assertMcpToolsAvailable, type AssertMcpToolsAvailableResult } from "./mcp-surface-check";
import { loadEnvFileValues } from "./root-env";

interface RuntimePackageMetadata {
  readonly version?: string;
  readonly datacore?: {
    readonly imageRepository?: string;
  };
}

function readRuntimePackageMetadata(rootDir: string): RuntimePackageMetadata {
  const payload = readJsonObject(join(rootDir, "services", "runtime", "package.json"));
  const datacore = isJsonObject(payload?.datacore) ? payload.datacore : undefined;
  return {
    ...(typeof payload?.version === "string" ? { version: payload.version } : {}),
    ...(typeof datacore?.imageRepository === "string"
      ? { datacore: { imageRepository: datacore.imageRepository } }
      : {}),
  };
}

function resolveExpectedRuntimeImage(env: NodeJS.ProcessEnv, runtimePackage: RuntimePackageMetadata): string | null {
  const explicit = env.DATACORE_RUNTIME_IMAGE || env.DATACORE_IMAGE;
  if (explicit) return explicit;

  const repository = env.DATACORE_IMAGE_REPOSITORY || runtimePackage.datacore?.imageRepository;
  const version = runtimePackage.version;
  return repository && version ? `${repository}:${version}` : null;
}

function mcpSurfaceSummary(result: AssertMcpToolsAvailableResult): StatusMcpSurfaceSummary {
  const diagnostic = result.status === "ok"
    ? undefined
    : result.status === "missing-tools"
      ? result.remediation
      : result.diagnostic;

  return {
    status: result.status === "ok" ? "pass" : "fail",
    check_status: result.status,
    available_tool_count:
      result.status === "ok" || result.status === "missing-tools"
        ? result.availableTools.length
        : null,
    required_tool_count: RUNTIME_MCP_TOOLS_ALL.length,
    missing_tools: result.status === "missing-tools" ? result.missing : [],
    ...(diagnostic === undefined ? {} : { diagnostic }),
  };
}

function classifyCurrentSource(signals: readonly StatusSignalStatus[]): StatusCurrentSourceStatus {
  if (signals.some((signal) => signal === "fail")) return "drifted";
  if (signals.every((signal) => signal === "pass")) return "current-source";
  return "unknown";
}

function isOpaqueImageIdentifier(value: string): boolean {
  return /^(?:sha256:)?[a-f0-9]{12,64}$/iu.test(value);
}

function classifyImageIdentity(actual: string, expected: string | null): StatusSignalStatus {
  if (!expected) return "unknown";
  if (actual === expected) return "pass";
  return isOpaqueImageIdentifier(actual) ? "unknown" : "fail";
}

function runtimeVersionSummary(actual: string | null, expected: string | null, diagnostic: string | null): StatusRuntimeVersionSummary {
  if (!expected) {
    return {
      status: "unknown",
      actual,
      expected,
      diagnostic: diagnostic ?? "Could not resolve expected Runtime version from services/runtime/package.json.",
    };
  }
  if (!actual) {
    return {
      status: "unknown",
      actual,
      expected,
      diagnostic: diagnostic ?? "Runtime MCP initialize did not expose version metadata.",
    };
  }
  return {
    status: actual === expected ? "pass" : "fail",
    actual,
    expected,
    diagnostic: actual === expected ? undefined : `Runtime version ${actual} does not match current source version ${expected}.`,
  };
}

async function buildActiveWorkspaceCandidateSummary(
  workspacesRoot: string,
  env: NodeJS.ProcessEnv,
  runtimePackage: RuntimePackageMetadata,
  candidate: ReturnType<typeof discoverActiveWorkspaces>["candidates"][number],
): Promise<StatusActiveWorkspaceCandidateSummary> {
  const workspace = candidate.portMatchedWorkspace ?? candidate.composeLabelMatchedWorkspace;
  const runtimeMcpUrl = runtimeMcpUrlForBaseUrl(`http://${LOCAL_LOOPBACK_HOST}:${candidate.hostPort}`);
  const workspaceEnvPath = workspace ? join(workspacesRoot, workspace, ".env") : null;
  const workspaceEnv = workspaceEnvPath ? loadEnvFileValues(workspaceEnvPath, env) : env;
  const expectedImage = resolveExpectedRuntimeImage(workspaceEnv, runtimePackage);
  const imageStatus = classifyImageIdentity(candidate.imageId, expectedImage);
  const coordinatorPort = workspaceEnv[WORKSPACE_DECLARED_RUNTIME_HOST_PORT_VAR] === candidate.hostPort
    ? workspaceEnv.COORDINATOR_HTTP_PORT
    : undefined;
  const coordinatorReadyUrl = coordinatorPort
    ? readyUrlForBaseUrl(`http://${LOCAL_LOOPBACK_HOST}:${coordinatorPort}`)
    : null;
  const coordinatorReady = coordinatorReadyUrl
    ? await endpointRespondsOk(coordinatorReadyUrl, { timeoutMs: 5000 })
    : null;

  let mcpSurface: StatusMcpSurfaceSummary = {
    status: "fail",
    check_status: "credential-error",
    available_tool_count: null,
    required_tool_count: RUNTIME_MCP_TOOLS_ALL.length,
    missing_tools: [],
    diagnostic: "No workspace credential file was available for MCP surface checks.",
  };
  let version: StatusRuntimeVersionSummary = runtimeVersionSummary(null, runtimePackage.version ?? null, "No workspace credential file was available for MCP initialize.");

  if (workspace) {
    const tokenEnvPath = join(workspacesRoot, workspace, "generated", "client-tokens.env");
    try {
      const credentials = discoverFrontDoorCredentials("desktop", tokenEnvPath, env);
      mcpSurface = mcpSurfaceSummary(await assertMcpToolsAvailable({
        runtimeMcpUrl,
        token: credentials.token,
        requiredTools: RUNTIME_MCP_TOOLS_ALL,
      }));
      const initialize = await fetchMcpInitializeVersion(runtimeMcpUrl, credentials.token);
      version = runtimeVersionSummary(initialize.version, runtimePackage.version ?? null, initialize.diagnostic);
    } catch (error) {
      const diagnostic = errorMessage(error);
      mcpSurface = { ...mcpSurface, diagnostic };
      version = runtimeVersionSummary(null, runtimePackage.version ?? null, diagnostic);
    }
  }

  const workspaceStatus: StatusSignalStatus = candidate.status === "matched" ? "pass" : "fail";
  const coordinatorStatus: StatusSignalStatus = coordinatorReady === null ? "unknown" : coordinatorReady ? "pass" : "fail";
  const currentSourceStatus = classifyCurrentSource([
    workspaceStatus,
    coordinatorStatus,
    imageStatus,
    mcpSurface.status,
    version.status,
  ]);

  return {
    container_name: candidate.containerName,
    compose_project: candidate.composeProject,
    host_port: candidate.hostPort,
    workspace,
    candidate_status: candidate.status,
    runtime_mcp_url: runtimeMcpUrl,
    coordinator_ready_url: coordinatorReadyUrl,
    coordinator_ready: coordinatorReady,
    current_source_status: currentSourceStatus,
    image_identity: {
      status: imageStatus,
      actual: candidate.imageId,
      expected: expectedImage,
      diagnostic: imageStatus === "pass"
        ? undefined
        : expectedImage && isOpaqueImageIdentifier(candidate.imageId)
          ? `Docker reported opaque image id ${candidate.imageId}; expected image reference is ${expectedImage}.`
          : expectedImage
            ? `Runtime container image ${candidate.imageId} does not match expected image ${expectedImage}.`
            : "Could not resolve expected image from workspace/root DATACORE_RUNTIME_IMAGE, DATACORE_IMAGE, or DATACORE_IMAGE_REPOSITORY.",
    },
    mcp_surface: mcpSurface,
    runtime_version: version,
  };
}

export async function buildActiveWorkspacesSummary(rootDir: string, env: NodeJS.ProcessEnv): Promise<StatusActiveWorkspacesSummary> {
  const discovered = discoverActiveWorkspaces({ homeDir: env.HOME });
  const runtimePackage = readRuntimePackageMetadata(rootDir);
  return {
    status: discovered.status,
    workspaces_root: discovered.workspacesRoot,
    diagnostic: discovered.diagnostic,
    unreadable_workspaces: discovered.unreadableWorkspaces.map((entry) => ({ path: entry.path, reason: entry.reason })),
    candidates: await Promise.all(
      discovered.candidates.map((candidate) =>
        buildActiveWorkspaceCandidateSummary(discovered.workspacesRoot, env, runtimePackage, candidate),
      ),
    ),
  };
}
