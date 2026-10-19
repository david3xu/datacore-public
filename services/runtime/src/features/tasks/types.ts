import type { EventContext, StoredEvent } from "../../platform/events/envelope.js";
import type { WorkerView } from "../workers/service.js";
import type {
  LifecycleStatus,
  ReviewVerdict,
  TaskAction,
  TaskPhase,
} from "./parsing.js";
import type {
  TaskLifecycleBlockerCategory,
  TaskWakeReadinessState,
  WorkspaceIntent,
} from "@datacore/lifecycle-vocabulary";

export interface StartTaskInput {
  readonly assignedTo?: string;
  readonly context?: EventContext;
  readonly phase?: string;
  readonly project?: string;
  readonly source: string;
  readonly status?: string;
  readonly summary: string;
  readonly taskId: string;
  readonly taskType?: string;
}

export interface UpdateTaskInput {
  readonly assignedTo?: string;
  readonly content: string;
  readonly context?: EventContext;
  readonly phase?: string;
  readonly project?: string;
  readonly source: string;
  readonly status: string;
  readonly taskId: string;
  readonly taskType?: string;
}

export interface TaskHistoryEvent {
  readonly content: string;
  readonly context?: EventContext;
  readonly eventId: string;
  readonly source: string;
  readonly status: LifecycleStatus;
  readonly timestamp: string;
  readonly type: string;
}

export interface TaskReviewVerdictView {
  readonly content: string;
  readonly evidence: readonly string[];
  readonly eventId: string;
  readonly source: string;
  readonly timestamp: string;
  readonly verdict: ReviewVerdict;
}

export interface TaskView {
  readonly assignedTo?: string;
  readonly createdAt: string;
  readonly decisionRef?: string;
  readonly dependsOn: readonly string[];
  readonly evidence: readonly string[];
  readonly eventCount: number;
  /** The task's own lifecycle events: `task_*` and `coordination_*`. */
  readonly events: readonly TaskHistoryEvent[];
  readonly latestReviewVerdict?: TaskReviewVerdictView;
  readonly phase?: TaskPhase;
  readonly project: string;
  readonly parentTaskId?: string;
  readonly requiredEvidence: readonly string[];
  readonly reviewFor?: string;
  readonly reworkOf?: string;
  readonly status: LifecycleStatus;
  readonly summary: string;
  readonly taskId: string;
  readonly taskType?: string;
  readonly updatedAt: string;
  readonly workspaceIntent?: WorkspaceIntent;
}

export interface TasksResponse {
  readonly count: number;
  readonly project: string;
  readonly statusFilter: string;
  readonly tasks: readonly TaskView[];
  readonly totalTasks: number;
}

export interface TaskClaim {
  readonly claimedAt: string;
  readonly claimantAgentId: string;
  readonly expiresAt: string;
  readonly leaseId: string;
  readonly project: string;
  readonly releasedAt?: string;
  readonly taskId: string;
  readonly taskType?: string;
}

export interface TaskActionRequestResult {
  readonly acceptedAction: TaskAction;
  readonly currentAssignedTo?: string;
  readonly currentStatus: LifecycleStatus;
  readonly event: StoredEvent;
  readonly requestedAssignedTo?: string;
  readonly taskId: string;
}

export interface TaskReviewVerdictResult {
  readonly acceptedVerdict: ReviewVerdict;
  readonly currentStatus: LifecycleStatus;
  readonly event: StoredEvent;
  readonly reviewFor: string;
  readonly taskId: string;
  readonly terminalEvent?: StoredEvent;
  readonly terminalStatus?: LifecycleStatus;
}

export interface TaskReviewReconciliationResult {
  readonly action: "blocked" | "completed" | "skipped";
  readonly event?: StoredEvent;
  readonly latestReviewVerdict?: TaskReviewVerdictView;
  readonly reason: string;
  readonly reviewFor?: string;
  readonly statusAfter: LifecycleStatus;
  readonly statusBefore: LifecycleStatus;
  readonly taskId: string;
}

export interface LatestTaskActionRequest {
  readonly action: TaskAction;
  readonly eventId: string;
  readonly requestedAssignedTo?: string;
  readonly source: string;
  readonly timestamp: string;
}

export interface TaskWakeReadiness {
  readonly blockedAgentId?: string;
  readonly reason: string;
  readonly state: TaskWakeReadinessState;
}

export interface TaskLifecycleBlocker {
  readonly category: TaskLifecycleBlockerCategory;
  readonly escalationReason?: string;
  readonly missingEvidence?: readonly string[];
  readonly reason: string;
  readonly relatedTaskId?: string;
}

export interface TaskLifecycleReadiness {
  readonly blockers: readonly TaskLifecycleBlocker[];
  readonly ready: boolean;
  readonly summary: string;
}

export interface TaskTeamState {
  readonly currentAssignedTo?: string;
  readonly eligibleWorkers: readonly WorkerView[];
  readonly lifecycleReadiness: TaskLifecycleReadiness;
  readonly latestActionRequest?: LatestTaskActionRequest;
  readonly latestReviewVerdict?: TaskReviewVerdictView;
  readonly lease?: TaskClaim;
  readonly phase?: TaskPhase;
  readonly project: string;
  readonly reviewFor?: string;
  readonly reworkOf?: string;
  readonly status: LifecycleStatus;
  readonly summary: string;
  readonly taskId: string;
  readonly taskType?: string;
  readonly workspaceIntent?: WorkspaceIntent;
  /**
   * Provenance of the launcher-presence read that produced eligibleWorkers'
   * liveness.
   *
   * This exists because buildWorkersMap seeds every registry worker with
   * live: false / not_live and only then overlays presence. When the presence
   * file is missing or unparseable, loadPresence returns an empty item list, so
   * every worker comes back not_live with the reason "No launcher presence is
   * currently recorded for this worker" -- a true statement about one worker
   * with no entry, and a false one when the whole file failed to load.
   *
   * listWorkers has always surfaced presenceStatus/presenceError so a caller can
   * tell those apart. listEligibleWorkers discarded them, so this projection
   * could not distinguish "nothing is live" from "liveness is unknown", and a
   * front door reading it would conclude nothing was dispatchable either way.
   */
  readonly workerPresenceSource: {
    readonly error?: string;
    readonly status: "invalid" | "loaded" | "missing";
  };
  readonly wakeReadiness: TaskWakeReadiness;
}

export interface AggregatingTask {
  assignedTo?: string;
  createdAt: string;
  decisionRef?: string;
  dependsOn: string[];
  evidence: Set<string>;
  events: TaskHistoryEvent[];
  latestReviewVerdict?: TaskReviewVerdictView;
  phase?: TaskPhase;
  project: string;
  parentTaskId?: string;
  requiredEvidence: readonly string[];
  reviewFor?: string;
  reworkOf?: string;
  status: LifecycleStatus;
  summary: string;
  taskId: string;
  taskType?: string;
  updatedAt: string;
  workspaceIntent?: WorkspaceIntent;
}
