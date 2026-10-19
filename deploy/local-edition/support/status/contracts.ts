import {
  DEFAULT_PROJECTION_MAX_AGE_SECONDS,
  PREFLIGHT_BLOCKED_REASON_NO_MATCHING_CAPABILITY,
  PREFLIGHT_BLOCKED_REMEDIATION_NO_MATCHING_CAPABILITY,
  PREFLIGHT_STATUSES_ALL,
  PREFLIGHT_STATUS_BLOCKED,
  PREFLIGHT_STATUS_OK,
  PREFLIGHT_STATUS_UNKNOWN,
  PREFLIGHT_UNKNOWN_REASON_CONTRACT_MISMATCH,
  PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE,
  PREFLIGHT_UNKNOWN_REASON_MALFORMED,
  PREFLIGHT_UNKNOWN_REASON_MISSING,
  PREFLIGHT_UNKNOWN_REASON_NOT_CONFIGURED,
  PREFLIGHT_UNKNOWN_REASON_STALE,
  PREFLIGHT_UNKNOWN_REASON_UNREADABLE,
  PROJECTION_CONTRACT_V1,
  PROJECTION_FILE_RELATIVE,
  PROJECTION_MAX_AGE_ENV,
  PROJECTION_PATH_ENV,
  type ExecutorCapabilityProjection,
  type ExecutorCapabilityTuple,
  type PreflightStatus,
} from '@datacore/runtime-contracts/executor-capability-projection';
import {
  MCP_TOOL_FRONT_DOOR_BRIEFING,
  MCP_TOOL_GET_PLANNING_LEDGERS,
} from '@datacore/runtime-contracts/runtime-mcp';
import type { ImplementationPipelineSection } from '@datacore/observability/implementation-pipeline';
import {
  FRONT_DOOR_RESOLVABLE_TASK_LIFECYCLE_BLOCKER_CATEGORIES,
  TASK_LIFECYCLE_BLOCKER_CATEGORIES,
  TASK_LIFECYCLE_BLOCKER_CATEGORY,
  type TaskLifecycleBlockerCategory,
  WORKER_LIVENESS_STATE,
  WORKER_LIVENESS_STATES,
  type WorkerLivenessState,
} from '@datacore/lifecycle-vocabulary';
import {
  DEFAULT_COORDINATOR_CONTAINER_NAME,
  DEFAULT_RUNTIME_CONTAINER_NAME,
} from '../local-compose';
import {
  PRESENCE_FILE_RELATIVE,
} from '../local-runtime-state';

// -----------------------------------------------------------------------------
// Manifest constants (intentionally exported; no inline magic strings).
// Anything that has external meaning — env var name, file path component,
// MCP tool name, exit code — is named here so the runtime contract is
// editable in one place.
// -----------------------------------------------------------------------------

export const ENV_RUNTIME_HTTP_PORT = "DATACORE_HTTP_PORT";
export const ENV_STATUS_PROJECT = "DATACORE_STATUS_PROJECT";
export const ENV_CLAUDE_DESKTOP_TOKEN = "CLAUDE_DESKTOP_TOKEN";
export const ENV_DATACORE_HOME = "DATACORE_HOME";
export const ENV_RUNTIME_CONTAINER_NAME = "DATACORE_LOCAL_RUNTIME_CONTAINER";
export const ENV_COORDINATOR_CONTAINER_NAME = "DATACORE_LOCAL_COORDINATOR_CONTAINER";

export const RUNTIME_CONTAINER_NAME_DEFAULT = DEFAULT_RUNTIME_CONTAINER_NAME;
export const COORDINATOR_CONTAINER_NAME_DEFAULT = DEFAULT_COORDINATOR_CONTAINER_NAME;
export { PRESENCE_FILE_RELATIVE };

export const COORDINATOR_EXECUTOR_CONFIG_ENV = "DATACORE_EXECUTOR_CONFIG_PATH";

// Coordinator publishes its capability assertion as a filesystem projection
// per ADR 0021. The CLI reads it (preferred over docker-exec into Coordinator)
// to attach a dispatch_preflight verdict to each task. Three-state:
// "ok" (a profile matches), "blocked" (none matches), or "unknown"
// (projection missing/malformed/stale — never invent certainty).
//
// Stable projection vocabulary is package-backed so Runtime, Coordinator,
// CLI tooling, and proofs do not drift independently.
export {
  DEFAULT_PROJECTION_MAX_AGE_SECONDS,
  PREFLIGHT_BLOCKED_REASON_NO_MATCHING_CAPABILITY,
  PREFLIGHT_BLOCKED_REMEDIATION_NO_MATCHING_CAPABILITY,
  PREFLIGHT_STATUSES_ALL,
  PREFLIGHT_STATUS_BLOCKED,
  PREFLIGHT_STATUS_OK,
  PREFLIGHT_STATUS_UNKNOWN,
  PREFLIGHT_UNKNOWN_REASON_CONTRACT_MISMATCH,
  PREFLIGHT_UNKNOWN_REASON_INVALID_SHAPE,
  PREFLIGHT_UNKNOWN_REASON_MALFORMED,
  PREFLIGHT_UNKNOWN_REASON_MISSING,
  PREFLIGHT_UNKNOWN_REASON_NOT_CONFIGURED,
  PREFLIGHT_UNKNOWN_REASON_STALE,
  PREFLIGHT_UNKNOWN_REASON_UNREADABLE,
  PROJECTION_CONTRACT_V1,
  PROJECTION_FILE_RELATIVE,
  PROJECTION_MAX_AGE_ENV,
  PROJECTION_PATH_ENV,
};
export type {
  ExecutorCapabilityProjection,
  ExecutorCapabilityTuple as ProjectionCapabilityTuple,
  PreflightStatus,
};

export {
  MCP_TOOL_FRONT_DOOR_BRIEFING,
  MCP_TOOL_GET_PLANNING_LEDGERS,
};

export const MCP_BRIDGE_PROCESS_NEEDLES = [
  "mcp-remote",
  "claude-desktop-datacore-mcp.js",
  "datacore-local-mcp-bridge.js",
] as const;
export const DEFAULT_MCP_TIMEOUT_MS = 10000;
export const DEFAULT_LEDGER_LIMIT = 50;

export const DEFAULT_WATCH_INTERVAL_SECONDS = 5;
export const MIN_WATCH_INTERVAL_SECONDS = 1;
export const MAX_WATCH_INTERVAL_SECONDS = 3600;
export const TERMINAL_CLEAR_SEQUENCE = "\x1b[2J\x1b[H";
export const WATCH_TIMESTAMP_KEY = "generated_at";

export const PROJECT_WILDCARD_NONE: readonly string[] = [];

export const EXIT_OK = 0;
export const EXIT_HAS_UNRESOLVABLE_BLOCKER = 1;
export const EXIT_USAGE_ERROR = 2;
export const EXIT_RUNTIME_UNREACHABLE = 3;

export const SECTION_LABEL_WORKERS = "WORKERS";
export const SECTION_LABEL_TASKS = "TASKS";
export const SECTION_LABEL_LEDGERS = "LEDGERS";
export const SECTION_LABEL_BRIDGE = "BRIDGE";

export const GLYPH_OK = "  ";
export const GLYPH_WARN = "! ";
export const GLYPH_BLOCK = "X ";

export const LIVENESS_STATE_HEARTBEAT_INVALID = WORKER_LIVENESS_STATE.heartbeatInvalid;
export const LIVENESS_STATE_HEARTBEAT_LIVE = WORKER_LIVENESS_STATE.heartbeatLive;
export const LIVENESS_STATE_HEARTBEAT_STALE = WORKER_LIVENESS_STATE.heartbeatStale;
export const LIVENESS_STATE_LAUNCHER_HINT = WORKER_LIVENESS_STATE.launcherHint;
export const LIVENESS_STATE_NOT_LIVE = WORKER_LIVENESS_STATE.notLive;

export const LIVENESS_STATES_ALL = WORKER_LIVENESS_STATES;

export type LivenessState = WorkerLivenessState;

// Padding width for label column when rendering the liveness breakdown.
// Wide enough for the longest enum value (`heartbeat_stale`, 15 chars).
export const LIVENESS_STATE_LABEL_WIDTH = 17;

export const LIFECYCLE_BLOCKER_CATEGORY_ACTIVE_REWORK =
  TASK_LIFECYCLE_BLOCKER_CATEGORY.activeRework;
export const LIFECYCLE_BLOCKER_CATEGORY_MISSING_DECISION_READINESS =
  TASK_LIFECYCLE_BLOCKER_CATEGORY.missingDecisionReadiness;
export const LIFECYCLE_BLOCKER_CATEGORY_MISSING_LESSON_CAPTURE =
  TASK_LIFECYCLE_BLOCKER_CATEGORY.missingLessonCapture;
export const LIFECYCLE_BLOCKER_CATEGORY_MISSING_REQUIRED_EVIDENCE =
  TASK_LIFECYCLE_BLOCKER_CATEGORY.missingRequiredEvidence;
export const LIFECYCLE_BLOCKER_CATEGORY_MISSING_REVIEW_VERDICT =
  TASK_LIFECYCLE_BLOCKER_CATEGORY.missingReviewVerdict;
export const LIFECYCLE_BLOCKER_CATEGORY_NO_ELIGIBLE_WORKER =
  TASK_LIFECYCLE_BLOCKER_CATEGORY.noEligibleWorker;
export const LIFECYCLE_BLOCKER_CATEGORY_TASK_BLOCKED =
  TASK_LIFECYCLE_BLOCKER_CATEGORY.taskBlocked;

export const LIFECYCLE_BLOCKER_CATEGORIES_ALL = TASK_LIFECYCLE_BLOCKER_CATEGORIES;

export type LifecycleBlockerCategory = TaskLifecycleBlockerCategory;

// Categories that the human at the front door can resolve via existing
// MCP tools (request_task_action, log_event for lessons/verdicts/evidence).
// `no_eligible_worker` is intentionally not in this set: it indicates an
// executor-config gap that requires editing executor profiles, not a
// front-door action.
export const FRONT_DOOR_RESOLVABLE_BLOCKER_CATEGORIES: ReadonlySet<LifecycleBlockerCategory> = new Set([
  ...FRONT_DOOR_RESOLVABLE_TASK_LIFECYCLE_BLOCKER_CATEGORIES,
]);

// Padding width for category column when rendering blockers per task.
// Wide enough for the longest enum value (`missing_decision_readiness`, 26 chars).
export const LIFECYCLE_BLOCKER_CATEGORY_LABEL_WIDTH = 28;

// -----------------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------------

export interface CliOptions {
  readonly project: string | undefined;
  readonly json: boolean;
  readonly mcpTimeoutMs: number;
  readonly watch: boolean;
  readonly intervalSeconds: number;
  readonly maxIterations: number | null;
}

export interface ResolvedConfig {
  readonly project: string;
  readonly runtimeMcpUrl: string;
  readonly bearerToken: string;
  readonly datacoreHome: string;
  readonly runtimeContainer: string;
  readonly coordinatorContainer: string;
  readonly mcpTimeoutMs: number;
  readonly json: boolean;
}

export interface ExecutorProfile {
  readonly executor_id: string;
  readonly target_agent: string;
  readonly mcp_tool_bundles?: readonly string[] | null;
  readonly projects?: readonly string[] | null;
  readonly phases?: readonly string[] | null;
  readonly task_types?: readonly string[] | null;
}

export interface BriefingTask {
  readonly task_id: string;
  readonly phase?: string | null;
  readonly status?: string;
  readonly assigned_to?: string;
  readonly project?: string;
  readonly task_type?: string | null;
}

export interface LifecycleBlocker {
  readonly category: LifecycleBlockerCategory;
  readonly reason: string;
  readonly escalation_reason?: string;
  readonly missing_evidence?: readonly string[];
  readonly related_task_id?: string;
}

export interface BriefingTaskTeamState {
  readonly task_id: string;
  readonly lifecycle_readiness?: {
    readonly blockers?: readonly Record<string, unknown>[];
    readonly ready?: boolean;
    readonly summary?: string;
  };
}

export interface BriefingWorker {
  readonly agent_id: string;
  readonly cli?: string;
  readonly model_alias?: string;
  readonly registered: boolean;
  readonly live: boolean;
  // db9d3a3+ honest-liveness fields. Optional for compat with older Runtime versions.
  readonly liveness_state?: LivenessState | string;
  readonly liveness_reason?: string;
  readonly last_heartbeat_at?: string;
  readonly stale_after_seconds?: number;
  readonly live_session_started_at?: string;
}

export interface PresenceEntry {
  readonly agent_id: string;
  readonly last_heartbeat_at?: string;
  readonly stale_after_seconds?: number;
  readonly pid?: string;
}

export interface BridgeProcess {
  readonly pid: number;
  readonly lstart: string;
  readonly startedAtMs: number;
  readonly command: string;
}

export interface ContainerInfo {
  readonly name: string;
  readonly status: "running" | "missing" | "error";
  readonly startedAtMs: number | null;
  readonly detail: string;
}

export interface WorkerSection {
  readonly label: typeof SECTION_LABEL_WORKERS;
  readonly registeredCount: number;
  readonly briefingLiveCount: number;
  readonly heartbeatLiveCount: number;
  readonly hasAuthoritativeLiveness: boolean;
  readonly livenessStateCounts: Record<LivenessState, number>;
  readonly workers: readonly {
    readonly agent_id: string;
    readonly cli: string | undefined;
    readonly model_alias: string | undefined;
    readonly briefingLive: boolean;
    readonly heartbeatLive: boolean;
    readonly heartbeatAgeSeconds: number | null;
    readonly livenessState: LivenessState | undefined;
    readonly livenessReason: string | undefined;
  }[];
  readonly notes: readonly string[];
}

export interface DispatchPreflight {
  readonly status: PreflightStatus;
  readonly reason?: string;
  readonly remediation?: string;
  readonly checked_at: string;
  readonly projection_version?: string;
}

export interface TaskRow {
  readonly task_id: string;
  readonly phase: string | undefined;
  readonly status: string | undefined;
  readonly assigned_to: string | undefined;
  readonly candidateProfileCount: number;
  readonly resolvable: boolean;
  readonly resolutionHint: string;
  readonly lifecycleBlockers: readonly LifecycleBlocker[];
  readonly lifecycleReady: boolean | undefined;
  readonly dispatch_preflight?: DispatchPreflight;
}

export interface TaskSection {
  readonly label: typeof SECTION_LABEL_TASKS;
  readonly activeCount: number;
  readonly tasks: readonly TaskRow[];
  readonly executorProfileCount: number;
  readonly notes: readonly string[];
}

export interface LedgerRow {
  readonly ledger_id: string;
  readonly status: string | undefined;
  readonly itemCount: number;
  readonly openItemCount: number;
}

export interface LedgerSection {
  readonly label: typeof SECTION_LABEL_LEDGERS;
  readonly totalCount: number;
  readonly openCount: number;
  readonly ledgers: readonly LedgerRow[];
  readonly notes: readonly string[];
}

export interface BridgeSection {
  readonly label: typeof SECTION_LABEL_BRIDGE;
  readonly bridges: readonly BridgeProcess[];
  readonly runtimeContainer: ContainerInfo;
  readonly staleBridges: readonly { readonly pid: number; readonly skewSeconds: number }[];
  readonly notes: readonly string[];
}

export interface StatusReport {
  readonly project: string;
  readonly workers: WorkerSection;
  readonly tasks: TaskSection;
  readonly implementationPipeline: ImplementationPipelineSection;
  readonly ledgers: LedgerSection;
  readonly bridge: BridgeSection;
}
