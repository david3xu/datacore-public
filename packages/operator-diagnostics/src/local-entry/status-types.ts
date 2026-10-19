import type {
  ActiveWorkspaceCandidateStatus,
  DiscoverActiveWorkspacesStatus,
} from "./active-workspace-types";
import type { AssertMcpToolsAvailableResult } from "./mcp-surface-check";

export type StatusCurrentSourceStatus = "current-source" | "drifted" | "unknown";
export type StatusSignalStatus = "pass" | "fail" | "unknown";

interface StatusSignalSummary {
  readonly status: StatusSignalStatus;
  readonly diagnostic?: string;
}

interface StatusImageIdentitySummary extends StatusSignalSummary {
  readonly actual: string;
  readonly expected: string | null;
}

export interface StatusMcpSurfaceSummary extends StatusSignalSummary {
  readonly check_status: AssertMcpToolsAvailableResult["status"] | "credential-error";
  readonly available_tool_count: number | null;
  readonly required_tool_count: number;
  readonly missing_tools: readonly string[];
}

export interface StatusRuntimeVersionSummary extends StatusSignalSummary {
  readonly actual: string | null;
  readonly expected: string | null;
}

export interface StatusActiveWorkspaceCandidateSummary {
  readonly container_name: string;
  readonly compose_project: string | null;
  readonly host_port: string;
  readonly workspace: string | null;
  readonly candidate_status: ActiveWorkspaceCandidateStatus;
  readonly runtime_mcp_url: string;
  readonly coordinator_ready_url: string | null;
  readonly coordinator_ready: boolean | null;
  readonly current_source_status: StatusCurrentSourceStatus;
  readonly image_identity: StatusImageIdentitySummary;
  readonly mcp_surface: StatusMcpSurfaceSummary;
  readonly runtime_version: StatusRuntimeVersionSummary;
}

export interface StatusActiveWorkspacesSummary {
  readonly status: DiscoverActiveWorkspacesStatus;
  readonly workspaces_root: string;
  readonly diagnostic: string;
  readonly candidates: readonly StatusActiveWorkspaceCandidateSummary[];
  readonly unreadable_workspaces: readonly { readonly path: string; readonly reason: string }[];
}

export interface StatusSummaryOptions {
  readonly outputPath: string;
  readonly runtimeMcpUrl: string;
  readonly runtimeReadyUrl: string;
  readonly runtimeReady: boolean;
  readonly coordinatorReadyUrl: string;
  readonly coordinatorReady: boolean;
  readonly gatewayReadyUrl: string;
  readonly gatewayReady: boolean;
  readonly tokenEnv: string;
  readonly generatedConfig: string;
  readonly generatedVerifyExit: number;
  readonly generatedVerifyLog: string;
  readonly liveConfig: string;
  readonly liveConfigExists: boolean;
  readonly checkLiveConfig: boolean;
  readonly liveVerifyExit: number;
  readonly liveVerifyLog: string;
  readonly activeWorkspaces?: StatusActiveWorkspacesSummary;
}

export interface StatusProbeOptions {
  readonly rootDir: string;
  readonly artifactDir: string;
  readonly outputPath: string;
  readonly checkLiveConfig: boolean;
  readonly env?: NodeJS.ProcessEnv;
}

export interface ProofSummaryOptions {
  readonly outputPath: string;
  readonly runtimeUrl: string;
  readonly claudeDesktopConfigPath: string;
}
