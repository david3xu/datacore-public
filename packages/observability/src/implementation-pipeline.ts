/**
 * Implementation-pipeline stage derivation for DCP-OBS-3 (workflow-reliability Step 6).
 *
 * Pure projection over front_door_briefing task rows and task_team_states.
 * No new Runtime event types — stages map to existing task status, lease,
 * wake_readiness, lifecycle blockers, dispatch_preflight, and review verdicts.
 */

import {
  PREFLIGHT_STATUS_BLOCKED,
  type PreflightStatus,
} from "@datacore/runtime-contracts/executor-capability-projection";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import {
  TASK_LIFECYCLE_BLOCKER_CATEGORY,
  TASK_PHASE,
  TASK_STATUS,
  TASK_WAKE_READINESS_STATE,
  REVIEW_VERDICT,
  isTaskLifecycleBlockerCategory,
  readOptionalString,
  type TaskLifecycleBlockerCategory,
} from "@datacore/lifecycle-vocabulary";

export const IMPLEMENTATION_PIPELINE_STAGE = {
  created: "created",
  dispatched: "dispatched",
  running: "running",
  failedDispatch: "failed_dispatch",
  completedWithEvidence: "completed_with_evidence",
  reviewPending: "review_pending",
  approved: "approved",
  rework: "rework",
} as const;

export const IMPLEMENTATION_PIPELINE_STAGES_ORDERED = Object.freeze([
  IMPLEMENTATION_PIPELINE_STAGE.created,
  IMPLEMENTATION_PIPELINE_STAGE.dispatched,
  IMPLEMENTATION_PIPELINE_STAGE.running,
  IMPLEMENTATION_PIPELINE_STAGE.failedDispatch,
  IMPLEMENTATION_PIPELINE_STAGE.completedWithEvidence,
  IMPLEMENTATION_PIPELINE_STAGE.reviewPending,
  IMPLEMENTATION_PIPELINE_STAGE.approved,
  IMPLEMENTATION_PIPELINE_STAGE.rework,
] as const);

export type ImplementationPipelineStage =
  (typeof IMPLEMENTATION_PIPELINE_STAGES_ORDERED)[number];

export const SECTION_LABEL_IMPLEMENTATION_PIPELINE = "IMPLEMENTATION_PIPELINE";

export interface PipelineLifecycleBlocker {
  readonly category: TaskLifecycleBlockerCategory;
  readonly reason: string;
}

export interface PipelineDispatchPreflight {
  readonly status: PreflightStatus;
}

export interface PipelineBriefingTask {
  readonly phase?: string | null;
  readonly status?: string;
  readonly task_id: string;
  readonly task_type?: string | null;
}

export interface PipelineTaskRow {
  readonly assigned_to: string | undefined;
  readonly dispatch_preflight?: PipelineDispatchPreflight;
  readonly phase: string | undefined;
  readonly status: string | undefined;
  readonly task_id: string;
}

export interface ImplementationPipelineEntry {
  readonly assigned_to: string | undefined;
  readonly phase: string | undefined;
  readonly stage: ImplementationPipelineStage;
  readonly status: string | undefined;
  readonly task_id: string;
}

export interface ImplementationPipelineColumn {
  readonly entries: readonly ImplementationPipelineEntry[];
  readonly stage: ImplementationPipelineStage;
}

export interface ImplementationPipelineSection {
  readonly columns: readonly ImplementationPipelineColumn[];
  readonly label: typeof SECTION_LABEL_IMPLEMENTATION_PIPELINE;
  readonly notes: readonly string[];
  readonly totalCount: number;
}

interface TeamStatePipelineSnapshot {
  readonly latestReviewVerdict: string | undefined;
  readonly leasePresent: boolean;
  readonly lifecycleBlockers: readonly PipelineLifecycleBlocker[];
  readonly lifecycleReady: boolean | undefined;
  readonly status: string | undefined;
  readonly wakeReadinessState: string | undefined;
}

const TEAM_STATE_TASK_ID_KEY = "task_id";
const TEAM_STATE_STATUS_KEY = "status";
const TEAM_STATE_REVIEW_FOR_KEY = "review_for";
const TEAM_STATE_WAKE_READINESS_KEY = "wake_readiness";
const TEAM_STATE_WAKE_STATE_KEY = "state";
const TEAM_STATE_LEASE_KEY = "lease";
const TEAM_STATE_LATEST_REVIEW_VERDICT_KEY = "latest_review_verdict";
const TEAM_STATE_VERDICT_KEY = "verdict";
const TEAM_STATE_LIFECYCLE_READINESS_KEY = "lifecycle_readiness";
const LIFECYCLE_READINESS_BLOCKERS_KEY = "blockers";
const LIFECYCLE_READINESS_READY_KEY = "ready";

const TASK_TYPE_IMPLEMENTATION = "implementation";

function parsePipelineLifecycleBlocker(
  raw: unknown,
): PipelineLifecycleBlocker | undefined {
  if (!isJsonObject(raw)) return undefined;
  const category = raw["category"];
  if (typeof category !== "string" || !isTaskLifecycleBlockerCategory(category)) {
    return undefined;
  }
  const reason = readOptionalString(raw["reason"]);
  if (!reason) return undefined;
  return { category, reason };
}

function parseLifecycleReadinessForPipeline(
  readiness: Record<string, unknown> | undefined,
): { readonly blockers: readonly PipelineLifecycleBlocker[]; readonly ready: boolean | undefined } {
  const rawBlockers = readiness?.[LIFECYCLE_READINESS_BLOCKERS_KEY];
  const blockers: PipelineLifecycleBlocker[] = [];
  if (Array.isArray(rawBlockers)) {
    for (const entry of rawBlockers) {
      const parsed = parsePipelineLifecycleBlocker(entry);
      if (parsed) blockers.push(parsed);
    }
  }
  const readyRaw = readiness?.[LIFECYCLE_READINESS_READY_KEY];
  return {
    blockers,
    ready: typeof readyRaw === "boolean" ? readyRaw : undefined,
  };
}

export function isImplementationPipelineTask(task: {
  readonly phase?: string | null;
  readonly task_type?: string | null;
}): boolean {
  return (
    task.task_type === TASK_TYPE_IMPLEMENTATION
    || task.phase === TASK_PHASE.implementation
  );
}

function createTeamStatePipelineSnapshotReader(
  teamStates: readonly Record<string, unknown>[],
): (taskId: string) => TeamStatePipelineSnapshot | undefined {
  const firstStateByTaskId = new Map<string, Record<string, unknown>>();
  const readinessByTaskId = new Map<string, Record<string, unknown>>();
  for (const state of teamStates) {
    const taskId = state[TEAM_STATE_TASK_ID_KEY];
    if (typeof taskId !== "string") continue;
    if (!firstStateByTaskId.has(taskId)) firstStateByTaskId.set(taskId, state);

    const readiness = state[TEAM_STATE_LIFECYCLE_READINESS_KEY];
    if (
      !readinessByTaskId.has(taskId) &&
      isJsonObject(readiness)
    ) {
      readinessByTaskId.set(taskId, readiness);
    }
  }

  const snapshots = new Map<string, TeamStatePipelineSnapshot | undefined>();
  return (taskId) => {
    if (snapshots.has(taskId)) return snapshots.get(taskId);

    const state = firstStateByTaskId.get(taskId);
    if (!state) {
      snapshots.set(taskId, undefined);
      return undefined;
    }

    const wakeReadiness = state[TEAM_STATE_WAKE_READINESS_KEY];
    const latestReviewVerdict = state[TEAM_STATE_LATEST_REVIEW_VERDICT_KEY];
    const { blockers, ready } = parseLifecycleReadinessForPipeline(readinessByTaskId.get(taskId));

    const snapshot = {
      wakeReadinessState:
        isJsonObject(wakeReadiness)
          ? readOptionalString(wakeReadiness[TEAM_STATE_WAKE_STATE_KEY])
          : undefined,
      latestReviewVerdict:
        isJsonObject(latestReviewVerdict)
          ? readOptionalString(latestReviewVerdict[TEAM_STATE_VERDICT_KEY])
          : undefined,
      leasePresent: state[TEAM_STATE_LEASE_KEY] != null,
      lifecycleBlockers: blockers,
      lifecycleReady: ready,
      status: readOptionalString(state[TEAM_STATE_STATUS_KEY]),
    };
    snapshots.set(taskId, snapshot);
    return snapshot;
  };
}

function buildReviewTasksByImplId(
  teamStates: readonly Record<string, unknown>[],
  snapshotForTask: (taskId: string) => TeamStatePipelineSnapshot | undefined,
): ReadonlyMap<string, TeamStatePipelineSnapshot> {
  const index = new Map<string, TeamStatePipelineSnapshot>();

  for (const state of teamStates) {
    const taskId = readOptionalString(state[TEAM_STATE_TASK_ID_KEY]);
    const reviewFor = readOptionalString(state[TEAM_STATE_REVIEW_FOR_KEY]);
    if (!taskId || !reviewFor) continue;

    const snapshot = snapshotForTask(taskId);
    if (snapshot) {
      index.set(reviewFor, snapshot);
    }
  }

  return index;
}

export function deriveImplementationPipelineStage(input: {
  readonly dispatchPreflight?: PipelineDispatchPreflight;
  readonly linkedReview?: TeamStatePipelineSnapshot;
  readonly task: Pick<PipelineBriefingTask, "phase" | "status" | "task_type">;
  readonly teamState?: TeamStatePipelineSnapshot;
}): ImplementationPipelineStage | null {
  if (!isImplementationPipelineTask(input.task)) {
    return null;
  }

  const status = input.task.status ?? input.teamState?.status;
  const blockers = input.teamState?.lifecycleBlockers ?? [];
  const lifecycleReady = input.teamState?.lifecycleReady;
  const wakeState = input.teamState?.wakeReadinessState;
  const linkedVerdict = input.linkedReview?.latestReviewVerdict;
  const hasBlocker = (category: TaskLifecycleBlockerCategory): boolean =>
    blockers.some((blocker) => blocker.category === category);

  if (linkedVerdict === REVIEW_VERDICT.approved) {
    return IMPLEMENTATION_PIPELINE_STAGE.approved;
  }

  if (
    linkedVerdict === REVIEW_VERDICT.reworkRequested
    || status === TASK_STATUS.rework
    || hasBlocker(TASK_LIFECYCLE_BLOCKER_CATEGORY.activeRework)
  ) {
    return IMPLEMENTATION_PIPELINE_STAGE.rework;
  }

  if (status === TASK_STATUS.completed) {
    if (
      hasBlocker(TASK_LIFECYCLE_BLOCKER_CATEGORY.missingReviewVerdict)
      || (input.linkedReview && !input.linkedReview.latestReviewVerdict)
      || (input.linkedReview && input.linkedReview.status !== TASK_STATUS.completed)
    ) {
      return IMPLEMENTATION_PIPELINE_STAGE.reviewPending;
    }

    const missingEvidence = hasBlocker(TASK_LIFECYCLE_BLOCKER_CATEGORY.missingRequiredEvidence);
    if (!missingEvidence && (lifecycleReady === true || lifecycleReady === undefined)) {
      return IMPLEMENTATION_PIPELINE_STAGE.completedWithEvidence;
    }
  }

  if (
    input.dispatchPreflight?.status === PREFLIGHT_STATUS_BLOCKED
    || (wakeState === TASK_WAKE_READINESS_STATE.noEligibleWorker && status !== TASK_STATUS.completed)
    || hasBlocker(TASK_LIFECYCLE_BLOCKER_CATEGORY.noEligibleWorker)
  ) {
    return IMPLEMENTATION_PIPELINE_STAGE.failedDispatch;
  }

  if (status === TASK_STATUS.inProgress || wakeState === TASK_WAKE_READINESS_STATE.leased) {
    return IMPLEMENTATION_PIPELINE_STAGE.running;
  }

  if (input.teamState?.leasePresent) {
    return IMPLEMENTATION_PIPELINE_STAGE.dispatched;
  }

  return IMPLEMENTATION_PIPELINE_STAGE.created;
}

function emptyColumns(): Record<ImplementationPipelineStage, ImplementationPipelineEntry[]> {
  return {
    [IMPLEMENTATION_PIPELINE_STAGE.created]: [],
    [IMPLEMENTATION_PIPELINE_STAGE.dispatched]: [],
    [IMPLEMENTATION_PIPELINE_STAGE.running]: [],
    [IMPLEMENTATION_PIPELINE_STAGE.failedDispatch]: [],
    [IMPLEMENTATION_PIPELINE_STAGE.completedWithEvidence]: [],
    [IMPLEMENTATION_PIPELINE_STAGE.reviewPending]: [],
    [IMPLEMENTATION_PIPELINE_STAGE.approved]: [],
    [IMPLEMENTATION_PIPELINE_STAGE.rework]: [],
  };
}

export function buildImplementationPipelineSection(input: {
  readonly taskRows: readonly PipelineTaskRow[];
  readonly tasks: readonly PipelineBriefingTask[];
  readonly teamStates: readonly Record<string, unknown>[];
}): ImplementationPipelineSection {
  const snapshotForTask = createTeamStatePipelineSnapshotReader(input.teamStates);
  const reviewByImpl = buildReviewTasksByImplId(input.teamStates, snapshotForTask);
  const columns = emptyColumns();
  const taskById = new Map(input.tasks.map((task) => [task.task_id, task]));
  let totalCount = 0;

  for (const row of input.taskRows) {
    const task = taskById.get(row.task_id);
    if (!task || !isImplementationPipelineTask(task)) continue;

    const teamState = snapshotForTask(row.task_id);
    const stage = deriveImplementationPipelineStage({
      dispatchPreflight: row.dispatch_preflight,
      linkedReview: reviewByImpl.get(row.task_id),
      task,
      teamState,
    });
    if (!stage) continue;

    columns[stage].push({
      assigned_to: row.assigned_to,
      phase: row.phase,
      stage,
      status: row.status,
      task_id: row.task_id,
    });
    totalCount += 1;
  }

  const notes: string[] = [];
  const failedCount = columns[IMPLEMENTATION_PIPELINE_STAGE.failedDispatch].length;
  const reviewPendingCount = columns[IMPLEMENTATION_PIPELINE_STAGE.reviewPending].length;
  if (failedCount > 0) {
    notes.push(
      `${failedCount} implementation task(s) in failed_dispatch — check dispatch_preflight and worker eligibility`,
    );
  }
  if (reviewPendingCount > 0) {
    notes.push(
      `${reviewPendingCount} implementation task(s) waiting on review verdict or linked review completion`,
    );
  }

  return {
    columns: IMPLEMENTATION_PIPELINE_STAGES_ORDERED.map((stage) => ({
      entries: columns[stage],
      stage,
    })),
    label: SECTION_LABEL_IMPLEMENTATION_PIPELINE,
    notes,
    totalCount,
  };
}
