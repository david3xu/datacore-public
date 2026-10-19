import {
  isSubstantiatedEvidence,
  isWorkspaceIntentRequiredTaskType,
  missingWorkspaceIntentRequirements,
  readContextString,
  TASK_LIFECYCLE_BLOCKER_CATEGORY,
  TASK_PHASE,
  TASK_STATUS,
  workspaceIntentTargetViolatesForbiddenPaths,
} from "@datacore/lifecycle-vocabulary";

import { listEvidenceEntries, listRequiredEvidence } from "./normalization.js";
import type { StoredEvent } from "../../platform/events/envelope.js";
import type { WorkerView } from "../workers/service.js";
import type {
  TaskLifecycleBlocker,
  TaskLifecycleReadiness,
  TaskView,
  TaskWakeReadiness,
} from "./types.js";
import type { TaskPhase } from "./parsing.js";

export function hasDeclaredPhaseSupport(
  worker: WorkerView,
  phase: TaskPhase | undefined,
): boolean {
  if (!phase || worker.phases.length === 0) {
    return true;
  }

  return worker.phases.includes(phase);
}

const TASK_BLOCK_EVENT_TYPE = "task_block";
const ESCALATION_REASON_CONTEXT_KEY = "escalation_reason";

/**
 * Walk the task event history newest-first and return the escalation_reason
 * recorded by Coordinator on the most recent task_block event, if any.
 *
 * Coordinator writes this field via blockTaskForEscalatedFailure when route
 * lookup or wake-readiness rejects a task. Surfacing it in lifecycle_readiness
 * lets the front door distinguish "Coordinator gave up — fix the executor
 * profiles" from "a human marked this blocked".
 */
export function readLatestEscalationReason(
  history: readonly StoredEvent[],
): string | undefined {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const event = history[index];
    if (!event || event.type !== TASK_BLOCK_EVENT_TYPE) continue;
    const reason = readContextString(event.context, ESCALATION_REASON_CONTEXT_KEY);
    if (reason) {
      return reason;
    }
    return undefined;
  }
  return undefined;
}

interface MissingEvidenceReasons {
  readonly declared: string;
  readonly graph: string;
  readonly event: string;
}

/**
 * Push missing-evidence blockers (declared, graph-backed, event-backed)
 * onto `blockers`. Shared by the close-phase gate and the
 * completed-implementation advance gate (Wave-1 Gap 10, decision
 * 019ebc45-a555) so the evidence math lives in one place; only the
 * operator-facing reasons differ per call site.
 */
async function pushMissingEvidenceBlockers(
  blockers: TaskLifecycleBlocker[],
  input: {
    readonly findMissingRequiredEvidence: (
      events: readonly StoredEvent[],
    ) => readonly string[];
    readonly findMissingGraphBackedEvidence: (
      events: readonly StoredEvent[],
    ) => Promise<readonly string[]>;
    readonly findMissingEventBackedEvidence: (
      events: readonly StoredEvent[],
    ) => Promise<readonly string[]>;
    readonly history: readonly StoredEvent[];
  },
  reasons: MissingEvidenceReasons,
): Promise<void> {
  const missingEvidence = input.findMissingRequiredEvidence(input.history);
  if (missingEvidence.length > 0) {
    blockers.push({
      category: TASK_LIFECYCLE_BLOCKER_CATEGORY.missingRequiredEvidence,
      missingEvidence,
      reason: reasons.declared,
    });
  }

  const missingGraphEvidence = await input.findMissingGraphBackedEvidence(input.history);
  if (missingGraphEvidence.length > 0) {
    blockers.push({
      category: TASK_LIFECYCLE_BLOCKER_CATEGORY.missingRequiredEvidence,
      missingEvidence: missingGraphEvidence,
      reason: reasons.graph,
    });
  }

  const missingEventEvidence = await input.findMissingEventBackedEvidence(input.history);
  if (missingEventEvidence.length > 0) {
    blockers.push({
      category: TASK_LIFECYCLE_BLOCKER_CATEGORY.missingRequiredEvidence,
      missingEvidence: missingEventEvidence,
      reason: reasons.event,
    });
  }

  // Coverage accepts exact keys or "key: detail" entries. Exact keys remain
  // compatible, but cannot alone substantiate work. A rework that produced no commit passed with all six category
  // keys on 2026-08-28, while the rework that fixed every finding recorded none.
  // Requiring at least one entry that is not a bare category name separates the
  // two: a reviewer that actually ran the code wrote eleven such entries
  // ("bun test: 12 pass, 0 fail", "Remote refs/heads/main: 7e9992bb...").
  //
  // Only enforced once the declared keys are present, so this reports the
  // deeper problem rather than piling on a task that has recorded nothing yet.
  const requiredKeys = listRequiredEvidence(input.history);
  if (requiredKeys.length > 0 && missingEvidence.length === 0) {
    const entries = listEvidenceEntries(input.history);
    const substantiated = entries.filter((entry) => isSubstantiatedEvidence(entry, requiredKeys));
    if (substantiated.length === 0) {
      blockers.push({
        category: TASK_LIFECYCLE_BLOCKER_CATEGORY.unsubstantiatedEvidence,
        missingEvidence: requiredKeys,
        reason:
          "Every evidence entry is a bare category name. Record at least one entry that names "
          + "something checkable -- a commit sha, a command and its output, a path, or an event "
          + "id -- so the evidence states what was done rather than which boxes were ticked. "
          + "Use '<required key>: <detail>' to satisfy coverage and describe the evidence in one entry.",
      });
    }
  }
}

export async function buildTaskLifecycleReadiness(input: {
  readonly findMissingRequiredEvidence: (
    events: readonly StoredEvent[],
  ) => readonly string[];
  readonly findMissingGraphBackedEvidence: (
    events: readonly StoredEvent[],
  ) => Promise<readonly string[]>;
  readonly findMissingEventBackedEvidence: (
    events: readonly StoredEvent[],
  ) => Promise<readonly string[]>;
  readonly hasCloseLessonCapture: (task: TaskView) => Promise<boolean>;
  readonly hasImplementationReadinessLink: (task: TaskView) => Promise<boolean>;
  readonly hasLatestReviewVerdict: boolean;
  readonly history: readonly StoredEvent[];
  readonly task: TaskView;
  readonly wakeReadiness: TaskWakeReadiness;
}): Promise<TaskLifecycleReadiness> {
  const blockers: TaskLifecycleBlocker[] = [];

  // A review task inherits task_type from the task it reviews, so a review of
  // new-repository work arrives as workspace.new_repo with workspace_intent
  // null. Reviewing creates no repository, so there is nothing that could ever
  // populate that intent: the blocker is unsatisfiable by construction and the
  // task sits reporting ready:false while its review runs and completes
  // normally. That contradiction is what made an operator read a healthy review
  // as stalled. Gate on whether the task actually creates a repo, not on the
  // type it inherited.
  const createsRepository = input.task.phase !== TASK_PHASE.review && input.task.reviewFor === undefined;

  if (createsRepository && isWorkspaceIntentRequiredTaskType(input.task.taskType)) {
    const missingWorkspaceRequirements = missingWorkspaceIntentRequirements(input.task.workspaceIntent);
    if (missingWorkspaceRequirements.length > 0) {
      blockers.push({
        category: TASK_LIFECYCLE_BLOCKER_CATEGORY.missingWorkspaceIntent,
        missingEvidence: missingWorkspaceRequirements,
        reason:
          "New-repository work cannot dispatch until workspace_intent declares the target repo path, GitHub repo, and forbidden control-plane paths.",
      });
    } else if (workspaceIntentTargetViolatesForbiddenPaths(input.task.workspaceIntent)) {
      blockers.push({
        category: TASK_LIFECYCLE_BLOCKER_CATEGORY.unsafeWorkspaceTarget,
        reason:
          "New-repository work cannot dispatch because the target repo path is inside a forbidden control-plane path.",
      });
    }
  }

  if (input.task.phase === TASK_PHASE.implementation) {
    const hasReadinessLink = await input.hasImplementationReadinessLink(input.task);
    if (!hasReadinessLink) {
      blockers.push({
        category: TASK_LIFECYCLE_BLOCKER_CATEGORY.missingDecisionReadiness,
        reason:
          "Implementation cannot start until Runtime can see a decision_ref or linked design/decision task.",
      });
    }
  }

  // Wave-1 Gap 10 (decision 019ebc45-a555): a completed implementation
  // task is not ready to advance to review until its declared
  // required_evidence is satisfied. The Coordinator's
  // ReviewAutoDispatcher consults lifecycleReadiness.ready before
  // auto-creating a review task, so combined with Gap 3's
  // creation-time evidence default the unattended impl->review advance
  // is evidence-gated end to end. Manual send_to_review is
  // deliberately NOT gated here — an operator explicitly requesting
  // review is a human override. Rework-phase tasks are excluded: the
  // active_rework blocker below already holds them regardless of
  // evidence. Unphased tasks are treated as implementation, mirroring
  // the dispatcher's REVIEWABLE_PHASES.
  if (
    (input.task.phase === TASK_PHASE.implementation || input.task.phase === undefined) &&
    input.task.status === TASK_STATUS.completed
  ) {
    await pushMissingEvidenceBlockers(blockers, input, {
      declared: "Completed implementation cannot advance to review until required evidence is recorded.",
      graph: "Completed implementation cannot advance to review until graph-backed required evidence has matching Runtime graph events.",
      event: "Completed implementation cannot advance to review until event-backed required evidence has matching task-linked Runtime events.",
    });
  }

  if (input.task.phase === TASK_PHASE.review && !input.hasLatestReviewVerdict) {
    blockers.push({
      category: TASK_LIFECYCLE_BLOCKER_CATEGORY.missingReviewVerdict,
      reason:
        "Review cannot advance until an explicit Runtime review verdict is recorded.",
      ...(input.task.reviewFor ? { relatedTaskId: input.task.reviewFor } : {}),
    });
  }

  if (input.task.phase === TASK_PHASE.close) {
    await pushMissingEvidenceBlockers(blockers, input, {
      declared: "Task cannot close yet because required evidence is still missing.",
      graph: "Task cannot close yet because graph-backed required evidence is missing matching Runtime graph events.",
      event: "Task cannot close yet because event-backed required evidence is missing matching task-linked Runtime events.",
    });

    const hasLessonCapture = await input.hasCloseLessonCapture(input.task);
    if (!hasLessonCapture) {
      blockers.push({
        category: TASK_LIFECYCLE_BLOCKER_CATEGORY.missingLessonCapture,
        reason:
          "Task cannot close yet because no linked lesson event has been captured.",
      });
    }
  }

  // A rework exists because a reviewer rejected something. Nothing compared the
  // rework's completion against that verdict, so a rework could close by
  // re-asserting the very claim the reviewer disproved -- which is exactly what
  // happened on 2026-08-28: a rework reported "malformed-line handling working
  // correctly" at the unchanged commit, the claim the review had just refuted.
  //
  // Requiring the evidence to reference the rework source makes the completion
  // name what it addressed. Reviewers already emit this shape themselves
  // (`review_verdict_event:<id>`), so the vocabulary is not new.
  // Scoped to completion, matching the evidence gates: a rework that has not
  // finished yet has nothing to cite, and blocking it from the start would be
  // noise rather than a finding.
  if (input.task.reworkOf && input.task.status === TASK_STATUS.completed) {
    const source = input.task.reworkOf;
    const references = listEvidenceEntries(input.history).some((entry) => entry.includes(source));
    if (!references) {
      blockers.push({
        category: TASK_LIFECYCLE_BLOCKER_CATEGORY.reworkIgnoredVerdict,
        reason:
          `Rework of ${source} records no evidence referencing it. Cite the task or review `
          + "verdict this rework addresses, so the completion can be checked against the "
          + "findings that caused it rather than taken on trust.",
        relatedTaskId: source,
      });
    }
  }

  // A rework that has finished is not an active rework. Firing this on a
  // terminal task blocks it permanently: the reason says it "must be revised
  // before the lifecycle can advance" about work that has already been revised,
  // and the only recommended action is resolve_blocker, which no tool performs.
  // On 2026-08-28 both reworks of lifecycle-impl-eypctt4r sat completed behind
  // this with no reachable way forward for any identity.
  const reworkIsFinished =
    input.task.status === TASK_STATUS.completed || input.task.status === TASK_STATUS.failed;

  if (!reworkIsFinished && (input.task.phase === TASK_PHASE.rework || input.task.status === TASK_STATUS.rework)) {
    blockers.push({
      category: TASK_LIFECYCLE_BLOCKER_CATEGORY.activeRework,
      reason: input.task.reworkOf
        ? `Task is in rework for ${input.task.reworkOf} and must be revised before the lifecycle can advance.`
        : "Task is in rework and must be revised before the lifecycle can advance.",
      ...(input.task.reworkOf ? { relatedTaskId: input.task.reworkOf } : {}),
    });
  }

  if (input.wakeReadiness.state === "no_eligible_worker") {
    blockers.push({
      category: TASK_LIFECYCLE_BLOCKER_CATEGORY.noEligibleWorker,
      reason: input.wakeReadiness.reason,
    });
  }

  if (input.task.status === TASK_STATUS.blocked) {
    const escalationReason = readLatestEscalationReason(input.history);
    blockers.push({
      category: TASK_LIFECYCLE_BLOCKER_CATEGORY.taskBlocked,
      reason: escalationReason
        ? `Task was blocked by Coordinator: ${escalationReason}`
        : "Task is currently marked blocked and will not progress until it is released.",
      ...(escalationReason ? { escalationReason } : {}),
    });
  }

  return {
    blockers,
    ready: blockers.length === 0,
    summary:
      blockers[0]?.reason ??
      (input.task.phase === TASK_PHASE.close
        ? "Task is ready for close."
        : input.task.phase === TASK_PHASE.review
          ? "Review can proceed from the current Runtime state."
          : input.task.phase === TASK_PHASE.implementation
            ? "Implementation can proceed from the current Runtime state."
            : input.task.phase === TASK_PHASE.rework
              ? "Rework can proceed from the current Runtime state."
              : "No Runtime lifecycle blocker is currently preventing progress."),
  };
}
