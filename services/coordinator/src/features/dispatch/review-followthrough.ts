import {
  REVIEW_VERDICT,
  TASK_PHASE,
  TASK_STATUS,
} from "@datacore/lifecycle-vocabulary";
import { log } from "../../platform/logging/index.js";
import type { RuntimeTaskTeamState } from "../../runtime/client.js";
import {
  countReworkRequestedVerdictsForImplementation,
  designEscalationTaskIdFor,
  nextReworkChainPosition,
  type ReworkChainPosition,
  shouldEscalateReworkToDesign,
} from "./rework-iteration.js";

/**
 * Deterministic ids for the tasks a review verdict forks. One close task per
 * approved implementation; one rework task per review that requested rework.
 * Deterministic so a verdict is acted on once: the fork's existence is the
 * record that follow-through already ran.
 */
export function closeTaskIdFor(implementationTaskId: string): string {
  return `${implementationTaskId}-close`;
}

export function reworkTaskIdFor(reviewTaskId: string): string {
  return `${reviewTaskId}-rework`;
}

/** Anything that can start a Runtime task: the Coordinator's claimer or its Runtime client. */
interface TaskStarter {
  startTask(input: {
    readonly context: Record<string, unknown>;
    readonly project: string;
    readonly source: string;
    readonly status: typeof TASK_STATUS.created;
    readonly summary: string;
    readonly taskId: string;
  }): Promise<unknown>;
}

/** Anything that can update a Runtime task. */
interface TaskUpdater {
  updateTask(input: {
    readonly content: string;
    readonly context?: Record<string, unknown>;
    readonly project: string;
    readonly source: string;
    readonly status: typeof TASK_STATUS.blocked;
    readonly taskId: string;
  }): Promise<unknown>;
}

/**
 * Stop a rework chain that has hit the rework iteration limit: fork a design
 * task for the chain's root implementation and block the task whose review
 * asked for yet another rework. Shared by the dispatch follow-through and the
 * review auto-dispatcher, so both stop at the same point. Returns the design
 * task id, which is deterministic per (root, depth).
 */
export async function escalateReworkChainToDesign(
  client: TaskStarter & TaskUpdater,
  input: {
    readonly chain: ReworkChainPosition;
    readonly evidence: readonly string[];
    readonly limit: number;
    readonly project: string;
    readonly reviewFor: string;
    readonly reviewedPhase: string;
    readonly reviewerSource: string;
    readonly verdictContent: string;
  },
): Promise<string> {
  const designTaskId = designEscalationTaskIdFor(input.chain.root, input.chain.depth);
  const metadata = {
    coordinator_rework: {
      chain_depth: input.chain.depth,
      chain_root: input.chain.root,
      escalation: "design_after_limit",
      iteration: input.chain.depth,
      limit: input.limit,
    },
  };
  await client.startTask({
    context: {
      depends_on: [input.reviewFor],
      evidence: [...input.evidence],
      metadata,
      parent_task_id: input.reviewFor,
      phase: TASK_PHASE.design,
    },
    project: input.project,
    source: input.reviewerSource,
    status: TASK_STATUS.created,
    summary:
      `Redesign after ${input.chain.depth} rework iteration(s) on ${input.chain.root}: ${input.verdictContent}`,
    taskId: designTaskId,
  });
  await client.updateTask({
    content:
      `Rework iteration limit (${input.limit}) exceeded after ${input.chain.depth} rework cycle(s) on ${input.chain.root}; escalated to design task ${designTaskId}.`,
    context: { metadata, phase: input.reviewedPhase },
    project: input.project,
    source: input.reviewerSource,
    status: TASK_STATUS.blocked,
    taskId: input.reviewFor,
  });
  return designTaskId;
}

interface VerdictForkInput {
  readonly project: string;
  readonly reviewFor: string;
  readonly reviewTaskId: string;
  readonly reviewerSource: string;
  readonly verdictContent: string;
}

/**
 * Act on an approved verdict by forking a close task. The implementation is
 * not moved: completed -> created/assigned is refused by the Runtime's
 * status-regression guard (install-bug #5), whose remediation is a fresh task.
 * close is a front-door-owned phase, so the fork lands in the front door's
 * close-ready queue for lesson capture.
 */
export async function forkCloseTask(client: TaskStarter, input: VerdictForkInput): Promise<void> {
  await client.startTask({
    context: {
      depends_on: [input.reviewFor, input.reviewTaskId],
      parent_task_id: input.reviewFor,
      phase: TASK_PHASE.close,
    },
    project: input.project,
    source: input.reviewerSource,
    status: TASK_STATUS.created,
    summary: `Close ${input.reviewFor}: approved by review ${input.reviewTaskId}. ${input.verdictContent}`,
    taskId: closeTaskIdFor(input.reviewFor),
  });
}

/**
 * Act on a rework_requested verdict by forking a rework task, linked by
 * rework_of to the review whose findings it must address (the rework's
 * completion evidence has to cite it -- rework_ignored_verdict). The completed
 * implementation stays as history, for the same guard as forkCloseTask.
 */
export async function forkReworkTask(
  client: TaskStarter,
  input: VerdictForkInput & { readonly chain: ReworkChainPosition; readonly iteration: number },
): Promise<void> {
  await client.startTask({
    context: {
      depends_on: [input.reviewFor],
      metadata: {
        coordinator_rework: {
          // The chain this rework belongs to, so a rework of this rework is
          // counted against the same root (nextReworkChainPosition).
          chain_depth: input.chain.depth,
          chain_root: input.chain.root,
          iteration: input.iteration,
        },
      },
      parent_task_id: input.reviewFor,
      phase: TASK_PHASE.rework,
      rework_of: input.reviewTaskId,
    },
    project: input.project,
    source: input.reviewerSource,
    status: TASK_STATUS.created,
    summary: `Rework ${input.reviewFor} as requested by review ${input.reviewTaskId}: ${input.verdictContent}`,
    taskId: reworkTaskIdFor(input.reviewTaskId),
  });
}

export interface ReviewFollowThroughInput {
  readonly attempt: number;
  readonly leaseId: string;
  readonly project: string;
  readonly reviewFor?: string;
  readonly reviewTaskId: string;
  readonly reviewerSource: string;
  readonly verdict: NonNullable<RuntimeTaskTeamState["latestReviewVerdict"]>;
}

async function recordReviewFollowThroughEscalation(input: {
  readonly attempt: number;
  readonly content: string;
  readonly escalationReason: string;
  readonly leaseId: string;
  readonly observer: Pick<
    import("../../audit/observer.js").TaskExecutionObserver,
    "recordEscalated"
  >;
  readonly phase: string;
  readonly project: string;
  readonly reviewFor?: string;
  readonly reviewTaskId: string;
  readonly reviewerSource: string;
  readonly taskUpdater: Pick<import("../../claimer/service.js").TaskClaimer, "updateTask">;
}): Promise<void> {
  await input.observer.recordEscalated({
    attempt: input.attempt,
    escalationReason: input.escalationReason,
    leaseId: input.leaseId,
    project: input.project,
    taskId: input.reviewTaskId,
  });
  await input.taskUpdater.updateTask({
    content: input.content,
    context: {
      phase: input.phase,
      ...(input.reviewFor ? { review_for: input.reviewFor } : {}),
    },
    project: input.project,
    source: input.reviewerSource,
    status: TASK_STATUS.blocked,
    taskId: input.reviewTaskId,
  });
}

export async function applyReviewVerdictFollowThrough(input: {
  readonly claimer: Pick<
    import("../../claimer/service.js").TaskClaimer,
    "getTaskTeamState" | "listEvents" | "listTasks" | "startTask" | "updateTask"
  >;
  readonly observer: Pick<
    import("../../audit/observer.js").TaskExecutionObserver,
    "recordEscalated"
  >;
  readonly params: ReviewFollowThroughInput;
  /**
   * Wave-1 Gap 5: when set, rework_requested follow-through escalates
   * to a design task after this many rework iterations on the same
   * implementation task. Unset preserves the pre-Gap-5 behavior.
   */
  readonly reworkIterationLimit?: number;
}): Promise<void> {
  const { claimer, observer, params, reworkIterationLimit } = input;

  if (!params.reviewFor) {
    const reason = `Review verdict "${params.verdict.verdict}" cannot be applied because review_for is missing.`;
    await recordReviewFollowThroughEscalation({
      attempt: params.attempt,
      content: reason,
      escalationReason: reason,
      leaseId: params.leaseId,
      observer,
      phase: TASK_PHASE.review,
      project: params.project,
      reviewTaskId: params.reviewTaskId,
      reviewerSource: params.reviewerSource,
      taskUpdater: claimer,
    });
    log.warn("review_verdict_followthrough_invalid", {
      project: params.project,
      review_task_id: params.reviewTaskId,
      verdict: params.verdict.verdict,
    });
    return;
  }

  if (params.verdict.verdict === REVIEW_VERDICT.escalated) {
    const reason = `Review task ${params.reviewTaskId} escalated follow-through for ${params.reviewFor}.`;
    await recordReviewFollowThroughEscalation({
      attempt: params.attempt,
      content: `Review escalated for ${params.reviewFor}; manual follow-up is required before progress can continue.`,
      escalationReason: reason,
      leaseId: params.leaseId,
      observer,
      phase: TASK_PHASE.review,
      project: params.project,
      reviewFor: params.reviewFor,
      reviewTaskId: params.reviewTaskId,
      reviewerSource: params.reviewerSource,
      taskUpdater: claimer,
    });
    log.info("review_verdict_followthrough_escalated", {
      project: params.project,
      review_task_id: params.reviewTaskId,
      reviewed_task_id: params.reviewFor,
    });
    return;
  }

  const reviewedTask = await claimer.getTaskTeamState({
    project: params.project,
    taskId: params.reviewFor,
  });

  if (params.verdict.verdict === REVIEW_VERDICT.reworkRequested) {
    const verdictEvents = await claimer.listEvents({
      limit: 100,
      project: params.project,
      type: "task_review_verdict",
    });
    const reviewedTaskView = (await claimer.listTasks({
      limit: 1,
      project: params.project,
      status: "all",
      taskId: params.reviewFor,
    })).find((task) => task.task_id === params.reviewFor);
    const chainPosition = nextReworkChainPosition(reviewedTaskView ?? { task_id: params.reviewFor });
    // Rework verdicts recorded against this task, and its depth along the rework
    // chain: a rework task is reviewed on its own, so only the chain sees the
    // cycles before it. The larger of the two governs.
    const reworkCount = Math.max(
      countReworkRequestedVerdictsForImplementation({
        events: verdictEvents,
        implementationTaskId: params.reviewFor,
      }),
      chainPosition.depth,
    );
    const chain = { depth: reworkCount, root: chainPosition.root };

    if (
      reworkIterationLimit !== undefined
      && shouldEscalateReworkToDesign({
        limit: reworkIterationLimit,
        reworkCount,
      })
    ) {
      const designTaskId = await escalateReworkChainToDesign(claimer, {
        chain,
        evidence: params.verdict.evidence.length > 0
          ? params.verdict.evidence
          : [`review_verdict_event:${params.verdict.eventId}`],
        limit: reworkIterationLimit,
        project: params.project,
        reviewFor: params.reviewFor,
        reviewedPhase: reviewedTask.phase ?? TASK_PHASE.implementation,
        reviewerSource: params.reviewerSource,
        verdictContent: params.verdict.content,
      });
      await claimer.updateTask({
        content:
          `Recorded review verdict rework_requested for ${params.reviewFor} and escalated follow-through to design task ${designTaskId}.`,
        context: {
          phase: TASK_PHASE.review,
          review_for: params.reviewFor,
        },
        project: params.project,
        source: params.reviewerSource,
        status: TASK_STATUS.completed,
        taskId: params.reviewTaskId,
      });
      log.info("review_verdict_followthrough_rework_escalated_to_design", {
        chain_root: chain.root,
        design_task_id: designTaskId,
        project: params.project,
        review_task_id: params.reviewTaskId,
        reviewed_task_id: params.reviewFor,
        rework_count: reworkCount,
        rework_iteration_limit: reworkIterationLimit,
      });
      return;
    }

    // Fork a rework task instead of moving the implementation back to rework.
    // The Runtime refuses completed -> rework on update_task (the status-
    // regression guard, install-bug #5), and its own remediation is "task_fail
    // + a fresh task"; the front door's rework flow already works this way
    // (rework_of linkage). The completed implementation stays as history.
    await forkReworkTask(claimer, {
      chain,
      iteration: reworkCount,
      project: params.project,
      reviewFor: params.reviewFor,
      reviewTaskId: params.reviewTaskId,
      reviewerSource: params.reviewerSource,
      verdictContent: params.verdict.content,
    });
    await claimer.updateTask({
      content: `Recorded review verdict rework_requested for ${params.reviewFor} and handed follow-through back to rework.`,
      context: {
        phase: TASK_PHASE.review,
        review_for: params.reviewFor,
      },
      project: params.project,
      source: params.reviewerSource,
      status: TASK_STATUS.completed,
      taskId: params.reviewTaskId,
    });
    log.info("review_verdict_followthrough_rework", {
      project: params.project,
      review_task_id: params.reviewTaskId,
      reviewed_task_id: params.reviewFor,
    });
    return;
  }

  // Fork a close task instead of moving the implementation back into the
  // runnable lane: completed -> created/assigned is refused by the Runtime's
  // status-regression guard. close is a front-door-owned phase, so the fork
  // lands in the front door's close-ready queue for lesson capture.
  await forkCloseTask(claimer, {
    project: params.project,
    reviewFor: params.reviewFor,
    reviewTaskId: params.reviewTaskId,
    reviewerSource: params.reviewerSource,
    verdictContent: params.verdict.content,
  });
  await claimer.updateTask({
    content: `Recorded review verdict approved for ${params.reviewFor} and marked it close-ready.`,
    context: {
      phase: TASK_PHASE.review,
      review_for: params.reviewFor,
    },
    project: params.project,
    source: params.reviewerSource,
    status: TASK_STATUS.completed,
    taskId: params.reviewTaskId,
  });
  log.info("review_verdict_followthrough_approved", {
    project: params.project,
    review_task_id: params.reviewTaskId,
    reviewed_task_id: params.reviewFor,
  });
}
