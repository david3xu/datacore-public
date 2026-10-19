import { isTaskLifecycleBlockerCategory } from '@datacore/lifecycle-vocabulary';
import { evaluateDispatchPreflight, type ProjectionReadResult } from './preflight';
import {
  PREFLIGHT_STATUS_BLOCKED,
  PREFLIGHT_STATUS_UNKNOWN,
  PROJECT_WILDCARD_NONE,
  SECTION_LABEL_TASKS,
  type BriefingTask,
  type ExecutorProfile,
  type LifecycleBlocker,
  type LifecycleBlockerCategory,
  type TaskRow,
  type TaskSection,
} from './contracts';

export function profileMatchesTask(profile: ExecutorProfile, task: BriefingTask, project: string): boolean {
  // Project filter: empty/undefined/null means "any project".
  const projects = profile.projects ?? PROJECT_WILDCARD_NONE;
  if (projects.length > 0 && !projects.includes(project)) {
    return false;
  }

  // target_agent must match exactly when the task names one. A task with no
  // assigned_to is allowed to fan out to any profile (Coordinator picks).
  if (task.assigned_to && profile.target_agent !== task.assigned_to) {
    return false;
  }

  // Phase / task_type filter. A profile with neither filter accepts any phase.
  const phases = profile.phases ?? null;
  const taskTypes = profile.task_types ?? null;
  if (phases !== null) {
    if (task.phase && !phases.includes(task.phase)) return false;
  }
  if (taskTypes !== null) {
    if (!task.task_type) return false;
    if (!taskTypes.includes(task.task_type)) return false;
  }

  return true;
}

export function countCandidateProfiles(
  profiles: readonly ExecutorProfile[],
  task: BriefingTask,
  project: string,
): number {
  let count = 0;
  for (const profile of profiles) {
    if (profileMatchesTask(profile, task, project)) count += 1;
  }
  return count;
}

export function flattenBriefingTasks(
  briefing: Record<string, unknown>,
): BriefingTask[] {
  const tasksByPhase = (briefing.active_tasks_by_phase ?? {}) as Record<
    string,
    readonly BriefingTask[]
  >;
  const flat: BriefingTask[] = [];
  for (const [phaseName, phaseTasks] of Object.entries(tasksByPhase)) {
    if (!Array.isArray(phaseTasks)) continue;
    for (const task of phaseTasks) {
      const phase = task.phase ?? (phaseName === "unphased" ? undefined : phaseName);
      if (phase === undefined) {
        const { phase: _phase, ...taskWithoutPhase } = task;
        flat.push(taskWithoutPhase);
      } else {
        flat.push({ ...task, phase });
      }
    }
  }
  return flat;
}

export function buildTaskSection(
  briefing: Record<string, unknown>,
  profiles: readonly ExecutorProfile[],
  project: string,
  projectionRead?: ProjectionReadResult,
  nowMs: number = Date.now(),
): TaskSection {
  const flat = flattenBriefingTasks(briefing);

  const briefingBlockers = Array.isArray(briefing.blockers)
    ? (briefing.blockers as readonly Record<string, unknown>[])
    : [];

  const teamStates = Array.isArray(briefing.task_team_states)
    ? (briefing.task_team_states as readonly Record<string, unknown>[])
    : [];

  const rows: TaskRow[] = flat.map((task) => {
    const candidateCount = countCandidateProfiles(profiles, task, project);
    const resolvable = candidateCount > 0;
    const escalationReason = findEscalationReasonForTask(briefingBlockers, task.task_id);
    const { blockers: lifecycleBlockers, ready: lifecycleReady } =
      extractLifecycleReadinessForTask(teamStates, task.task_id);
    const resolutionHint = escalationReason
      ? `Coordinator escalation: ${escalationReason}`
      : resolvable
      ? "request_task_action can advance phase or release"
      : describeUnresolvable(task, profiles, project);
    const dispatch_preflight = projectionRead
      ? evaluateDispatchPreflight(task, project, projectionRead, nowMs)
      : undefined;
    return {
      task_id: task.task_id,
      phase: task.phase ?? undefined,
      status: task.status,
      assigned_to: task.assigned_to,
      candidateProfileCount: candidateCount,
      resolvable,
      resolutionHint,
      lifecycleBlockers,
      lifecycleReady,
      ...(dispatch_preflight !== undefined ? { dispatch_preflight } : {}),
    };
  });

  const notes: string[] = [];
  const unresolvable = rows.filter((row) => !row.resolvable).length;
  if (unresolvable > 0) {
    notes.push(
      `${unresolvable} task(s) have no executor profile that matches their (project, phase, assigned_to) — front-door action cannot resolve`,
    );
  }
  // Surface preflight-derived signals as section notes so the dashboard's
  // existing notes[] severity pipeline picks them up without per-row plumbing.
  if (projectionRead) {
    const blockedCount = rows.filter(
      (row) => row.dispatch_preflight?.status === PREFLIGHT_STATUS_BLOCKED,
    ).length;
    const unknownCount = rows.filter(
      (row) => row.dispatch_preflight?.status === PREFLIGHT_STATUS_UNKNOWN,
    ).length;
    if (blockedCount > 0) {
      notes.push(
        `${blockedCount} task(s) have dispatch_preflight=blocked — no capability tuple matches; edit Coordinator executor configuration and restart`,
      );
    }
    if (unknownCount > 0 && projectionRead.unknownReason) {
      notes.push(
        `dispatch_preflight=unknown for ${unknownCount} task(s): ${projectionRead.unknownReason}`,
      );
    }
  }

  return {
    label: SECTION_LABEL_TASKS,
    activeCount: flat.length,
    tasks: rows,
    executorProfileCount: profiles.length,
    notes,
  };
}

const BRIEFING_BLOCKER_TASK_ID_KEY = "task_id";
const BRIEFING_BLOCKER_ESCALATION_REASON_KEY = "escalation_reason";

export function findEscalationReasonForTask(
  blockers: readonly Record<string, unknown>[],
  taskId: string,
): string | undefined {
  for (const blocker of blockers) {
    if (blocker[BRIEFING_BLOCKER_TASK_ID_KEY] !== taskId) continue;
    const reason = blocker[BRIEFING_BLOCKER_ESCALATION_REASON_KEY];
    if (typeof reason === "string" && reason.trim().length > 0) {
      return reason.trim();
    }
  }
  return undefined;
}

export function isValidLifecycleBlockerCategory(
  value: unknown,
): value is LifecycleBlockerCategory {
  return typeof value === "string" && isTaskLifecycleBlockerCategory(value);
}

function readOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readOptionalStringArray(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const entry of value) {
    if (typeof entry === "string" && entry.trim().length > 0) out.push(entry.trim());
  }
  return out.length > 0 ? out : undefined;
}

export function parseLifecycleBlocker(
  raw: Record<string, unknown> | undefined | null,
): LifecycleBlocker | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const category = raw["category"];
  if (!isValidLifecycleBlockerCategory(category)) return undefined;
  const reason = readOptionalString(raw["reason"]);
  if (!reason) return undefined;
  const escalation_reason = readOptionalString(raw["escalation_reason"]);
  const missing_evidence = readOptionalStringArray(raw["missing_evidence"]);
  const related_task_id = readOptionalString(raw["related_task_id"]);
  return {
    category,
    reason,
    ...(escalation_reason !== undefined ? { escalation_reason } : {}),
    ...(missing_evidence !== undefined ? { missing_evidence } : {}),
    ...(related_task_id !== undefined ? { related_task_id } : {}),
  };
}

const TEAM_STATE_TASK_ID_KEY = "task_id";
const TEAM_STATE_LIFECYCLE_READINESS_KEY = "lifecycle_readiness";
const LIFECYCLE_READINESS_BLOCKERS_KEY = "blockers";
const LIFECYCLE_READINESS_READY_KEY = "ready";

export interface ExtractedLifecycleReadiness {
  readonly blockers: readonly LifecycleBlocker[];
  readonly ready: boolean | undefined;
}

export function extractLifecycleReadinessForTask(
  teamStates: readonly Record<string, unknown>[],
  taskId: string,
): ExtractedLifecycleReadiness {
  for (const state of teamStates) {
    if (state[TEAM_STATE_TASK_ID_KEY] !== taskId) continue;
    const readiness = state[TEAM_STATE_LIFECYCLE_READINESS_KEY];
    if (!readiness || typeof readiness !== "object" || Array.isArray(readiness)) continue;
    const readinessRecord = readiness as Record<string, unknown>;
    const rawBlockers = readinessRecord[LIFECYCLE_READINESS_BLOCKERS_KEY];
    const blockers: LifecycleBlocker[] = [];
    if (Array.isArray(rawBlockers)) {
      for (const entry of rawBlockers) {
        const parsed = parseLifecycleBlocker(entry as Record<string, unknown>);
        if (parsed) blockers.push(parsed);
      }
    }
    const readyRaw = readinessRecord[LIFECYCLE_READINESS_READY_KEY];
    const ready = typeof readyRaw === "boolean" ? readyRaw : undefined;
    return { blockers, ready };
  }
  return { blockers: [], ready: undefined };
}

function describeUnresolvable(
  task: BriefingTask,
  profiles: readonly ExecutorProfile[],
  project: string,
): string {
  const sameAgent = profiles.filter((profile) =>
    task.assigned_to ? profile.target_agent === task.assigned_to : true,
  );
  if (sameAgent.length === 0 && task.assigned_to) {
    return `no profile targets agent ${task.assigned_to}; reassign or add a profile`;
  }
  const sameAgentSameProject = sameAgent.filter((profile) => {
    const projects = profile.projects ?? PROJECT_WILDCARD_NONE;
    return projects.length === 0 || projects.includes(project);
  });
  if (sameAgentSameProject.length === 0) {
    return `agent ${task.assigned_to ?? "(any)"} has profiles, but none cover project ${project}`;
  }
  return `profiles cover agent and project, but none accept phase ${task.phase ?? "(unset)"}`;
}
