import {
  readContextString,
  REVIEW_VERDICT,
  TASK_PHASE,
  TASK_STATUS,
} from "@datacore/lifecycle-vocabulary";
import { isJsonObject } from "@datacore/runtime-client/coordinator-contracts";
import { errorMessageOrFallback } from "@datacore/workspace-tooling/error-message";
import { log } from "../../platform/logging/index.js";
import type {
  RuntimeClient,
  RuntimeTask,
} from "../../runtime/client.js";
import {
  closeTaskIdFor,
  escalateReworkChainToDesign,
  forkCloseTask,
  forkReworkTask,
  reworkTaskIdFor,
} from "./review-followthrough.js";
import {
  designEscalationTaskIdFor,
  nextReworkChainPosition,
  shouldEscalateReworkToDesign,
} from "./rework-iteration.js";

/**
 * Coordinator-side review auto-dispatcher (Phase 2-B from
 * docs/archive/product/completion-roadmap.md).
 *
 * On each poll tick, scans the project scope for completed
 * implementation and rework tasks that have no active review task.
 * For each candidate whose lifecycle evidence requirements are
 * satisfied, creates a review task automatically so the reviewer
 * can be dispatched without front-door intervention.
 *
 * The dispatcher mirrors the pattern used by
 * CoordinationEscalationWatchdog and CoordinationRecoveryWatchdog:
 * opt-in via `enabled`, bounded by `scanLimit`, and completely
 * idempotent — if a review task with the derived ID already exists,
 * the startTask call will fail with a conflict and the error is
 * swallowed so the tick continues.
 *
 * 2-C note: rework routing after `rework_requested` verdicts is
 * handled entirely by the existing review-followthrough.ts path:
 * the follow-through sets the implementation task back to
 * `TASK_STATUS.rework`, which is already in `RUNNABLE_TASK_STATUSES`
 * and is picked up by the main dispatch loop on the next poll tick.
 * No additional wiring is needed for 2-C.
 */

/** Terminal statuses for review tasks: once in these, no active review remains. */
const TERMINAL_REVIEW_TASK_STATUSES: ReadonlySet<string> = new Set([
  TASK_STATUS.completed,
  TASK_STATUS.failed,
]);

const REVIEWER_HINT_CONTEXT_KEY = "reviewer_hint";

/**
 * The summary of an auto-created review task: an instruction to review, with
 * the implementation's own summary quoted as the thing under review.
 *
 * It used to be `Review <id>: <implementation summary>`. An implementation
 * summary is written as orders ("Create X ..."), and a reviewer that could not
 * load its brief read those orders as its own: codex-review@gpt-5.6-terra, with
 * no Runtime tools, patched the implementation's file instead of reviewing it
 * (azure-smoke-e2e-loop-4-review, 2026-09-23). The summary is the one part of
 * the brief every worker receives, so it must say what the reviewer's job is.
 */
export function reviewSummaryFor(implementation: Pick<RuntimeTask, "summary" | "task_id">): string {
  return (
    `Review implementation task ${implementation.task_id}. You are the reviewer: ` +
    "inspect its result and evidence, do not modify any files, and record a review " +
    "verdict (approved or rework_requested, with the reason). " +
    `The implementation was asked to: "${implementation.summary}"`
  );
}

/**
 * The reviewer an implementation task asked for, if any.
 *
 * Same rule as the Runtime front door's send_to_review
 * (services/runtime/src/features/front-door/actions.ts reviewerHintFromTask):
 * newest event first; context.metadata.reviewer_hint (canonical) before the
 * legacy top-level context.reviewer_hint. The auto-dispatcher used to ignore the
 * hint, so an auto-created review never went to the reviewer an operator pinned.
 */
export function reviewerHintFromTask(task: RuntimeTask): string | undefined {
  for (let index = task.events.length - 1; index >= 0; index -= 1) {
    const context = (task.events[index] as { readonly context?: Record<string, unknown> } | undefined)?.context;
    if (!context) continue;
    const metadata = context.metadata;
    const fromMetadata = isJsonObject(metadata)
      ? readContextString(metadata, REVIEWER_HINT_CONTEXT_KEY)
      : undefined;
    if (fromMetadata) return fromMetadata;
    const fromLegacyTopLevel = readContextString(context, REVIEWER_HINT_CONTEXT_KEY);
    if (fromLegacyTopLevel) return fromLegacyTopLevel;
  }
  return undefined;
}

/** Implementation-like phases that require post-completion review. */
const REVIEWABLE_PHASES: ReadonlySet<string | undefined> = new Set([
  TASK_PHASE.implementation,
  TASK_PHASE.rework,
  undefined, // unphased tasks are treated as implementation
]);

/**
 * Derives a deterministic review task ID from the implementation task
 * ID. Mirrors the scheme used by Runtime's `reviewTaskIdFor` in
 * `services/runtime/src/features/front-door/actions.ts` so the IDs
 * are consistent regardless of who creates the review task.
 *
 * `sequence` is 1-based and increments when earlier review tasks for
 * the same implementation task are in terminal status. The
 * auto-dispatcher always uses sequence=1 for the first auto-created
 * review, and sequence=2 for a second attempt after a terminated first.
 */
function reviewTaskIdFor(implementationTaskId: string, sequence: number): string {
  const lifecyclePrefix = "lifecycle-impl-";
  const base = implementationTaskId.startsWith(lifecyclePrefix)
    ? `lifecycle-review-${implementationTaskId.slice(lifecyclePrefix.length)}`
    : `${implementationTaskId}-review`;
  return sequence <= 1 ? base : `${base}-${sequence}`;
}

/**
 * Most auto-created reviews one implementation may receive. A review that
 * finishes without settling the implementation (no verdict, a worker that
 * could not review) is terminal, so without a ceiling the dispatcher creates
 * another review every cycle and spends a worker run each time. Past the cap it
 * creates nothing and says so; an operator decides.
 */
export const MAX_AUTO_REVIEWS_PER_IMPLEMENTATION = 3;

type ExistingReviews =
  | { readonly kind: "active" }
  | { readonly kind: "cap_reached"; readonly lastFinished: RuntimeTask }
  | { readonly kind: "next"; readonly nextSequence: number; readonly lastFinished?: RuntimeTask };

/**
 * The verdict a review task recorded, read from its own task_review_verdict
 * events (newest first). Undefined when the review finished without one.
 */
export function reviewVerdictOf(review: RuntimeTask): string | undefined {
  for (let index = review.events.length - 1; index >= 0; index -= 1) {
    const event = review.events[index] as { readonly type?: string; readonly context?: Record<string, unknown> } | undefined;
    if (event?.type !== "task_review_verdict") continue;
    const verdict = readContextString(event.context, "review_verdict");
    if (verdict) return verdict;
  }
  return undefined;
}

/**
 * Find an implementation's existing auto-review ids by exact lookup -- review
 * ids are deterministic (reviewTaskIdFor) -- rather than from a bounded
 * project-wide task window, which silently misses older reviews.
 */
export async function findExistingReviews(
  client: {
    listTasks(input: {
      readonly limit?: number;
      readonly project?: string;
      readonly status?: string;
      readonly taskId?: string;
    }): Promise<readonly RuntimeTask[]>;
  },
  implementation: Pick<RuntimeTask, "project" | "task_id">,
): Promise<ExistingReviews> {
  let lastFinished: RuntimeTask | undefined;
  for (let sequence = 1; sequence <= MAX_AUTO_REVIEWS_PER_IMPLEMENTATION; sequence += 1) {
    const reviewTaskId = reviewTaskIdFor(implementation.task_id, sequence);
    const matches = await client.listTasks({
      limit: 1,
      project: implementation.project,
      status: "all",
      taskId: reviewTaskId,
    });
    // Filter by exact id: never trust a listing to have honoured the filter.
    const review = matches.find((task) => task.task_id === reviewTaskId);
    if (!review) {
      return { kind: "next", nextSequence: sequence, ...(lastFinished ? { lastFinished } : {}) };
    }
    if (!TERMINAL_REVIEW_TASK_STATUSES.has(review.status)) {
      return { kind: "active" };
    }
    lastFinished = review;
  }
  if (!lastFinished) {
    return { kind: "next", nextSequence: 1 };
  }
  return { kind: "cap_reached", lastFinished };
}

export interface ReviewAutoDispatcherOptions {
  readonly coordinatorAgentId: string;
  readonly enabled: boolean;
  /**
   * Project scope for task scanning. When undefined the dispatcher
   * uses the Runtime-side project scope (projectScope on the client).
   */
  readonly project: string | undefined;
  /** Maximum completed tasks to inspect per poll tick. */
  readonly scanLimit: number;
  /**
   * Stop a rework chain at a design task once its depth exceeds this
   * (DATACORE_REWORK_ITERATION_LIMIT). Unset means no limit.
   */
  readonly reworkIterationLimit?: number;
}

export class ReviewAutoDispatcher {
  /** Implementations whose cap_reached has already been warned this process. */
  private readonly capReachedReported = new Set<string>();
  /**
   * Implementations whose verdict fork (close or rework) is known to exist.
   * Settled work is otherwise re-checked on every poll -- up to four lookups
   * each -- for as long as it stays in the completed-task window (dcp2's
   * closed loops 4-6 were re-checked every 10 s, 2026-09-24). In-process only:
   * after a restart each is verified once more against the fork, which stays
   * the authoritative record.
   */
  private readonly settledImplementations = new Set<string>();

  constructor(
    private readonly runtimeClient: RuntimeClient,
    private readonly options: ReviewAutoDispatcherOptions,
  ) {}

  /**
   * Act once on a finished review's verdict: fork the close task (approved) or
   * the rework task (rework_requested). The fork's deterministic id is the
   * record that this already happened, so repeated polls and restarts create
   * nothing further.
   */
  private async settleVerdict(
    implementation: RuntimeTask,
    review: RuntimeTask,
    verdict: string,
  ): Promise<void> {
    const approved = verdict === REVIEW_VERDICT.approved;
    // A rework verdict continues the chain this implementation belongs to;
    // past the limit the chain stops at a design task instead of forking yet
    // another rework (before 2026-09-25 this path had no limit at all).
    const chain = approved ? undefined : nextReworkChainPosition(implementation);
    const limit = this.options.reworkIterationLimit;
    const escalate = chain !== undefined && limit !== undefined
      && shouldEscalateReworkToDesign({ limit, reworkCount: chain.depth });
    const forkTaskId = approved
      ? closeTaskIdFor(implementation.task_id)
      : escalate && chain
        ? designEscalationTaskIdFor(chain.root, chain.depth)
        : reworkTaskIdFor(review.task_id);
    const existingFork = (await this.runtimeClient.listTasks({
      limit: 1,
      project: implementation.project,
      status: "all",
      taskId: forkTaskId,
    })).find((task) => task.task_id === forkTaskId);
    if (existingFork) {
      this.settledImplementations.add(implementation.task_id);
      log.debug("review_verdict_already_settled", {
        fork_task_id: forkTaskId,
        project: implementation.project,
        review_task_id: review.task_id,
        task_id: implementation.task_id,
        verdict,
      });
      return;
    }

    const verdictEvent = [...review.events].reverse().find(
      (event) => (event as { readonly type?: string }).type === "task_review_verdict",
    ) as { readonly content?: string } | undefined;
    const fork = {
      project: implementation.project,
      reviewFor: implementation.task_id,
      reviewTaskId: review.task_id,
      reviewerSource: this.options.coordinatorAgentId,
      verdictContent: verdictEvent?.content ?? `Review verdict: ${verdict}.`,
    };
    try {
      if (approved) {
        await forkCloseTask(this.runtimeClient, fork);
      } else if (escalate && chain && limit !== undefined) {
        const verdictEventId = (verdictEvent as { readonly event_id?: string } | undefined)?.event_id;
        await escalateReworkChainToDesign(this.runtimeClient, {
          chain,
          evidence: [verdictEventId ? `review_verdict_event:${verdictEventId}` : `review_task:${review.task_id}`],
          limit,
          project: implementation.project,
          reviewFor: implementation.task_id,
          reviewedPhase: implementation.phase ?? TASK_PHASE.implementation,
          reviewerSource: this.options.coordinatorAgentId,
          verdictContent: fork.verdictContent,
        });
      } else if (chain) {
        // Which auto-review of this implementation asked for the rework.
        const reviewSequence = Number(/-review-(\d+)$/.exec(review.task_id)?.[1] ?? 1);
        await forkReworkTask(this.runtimeClient, { ...fork, chain, iteration: reviewSequence });
      }
      this.settledImplementations.add(implementation.task_id);
      log.info("review_verdict_settled", {
        fork_task_id: forkTaskId,
        project: implementation.project,
        review_task_id: review.task_id,
        task_id: implementation.task_id,
        verdict,
      });
    } catch (error) {
      log.warn("review_verdict_settle_failed", {
        error: errorMessageOrFallback(error, "unknown"),
        fork_task_id: forkTaskId,
        project: implementation.project,
        review_task_id: review.task_id,
        task_id: implementation.task_id,
      });
    }
  }

  async scheduleOnce(): Promise<void> {
    if (!this.options.enabled) {
      return;
    }

    // Step 1: collect completed implementation / rework tasks.
    const completedTasks = await this.runtimeClient.listTasks({
      limit: this.options.scanLimit,
      project: this.options.project,
      status: TASK_STATUS.completed,
    });

    const candidates = completedTasks.filter(
      (t) => REVIEWABLE_PHASES.has(t.phase) && !t.review_for,
    );
    if (candidates.length === 0) {
      return;
    }

    // Step 2 / 3: for each candidate, find its existing reviews by their
    // deterministic ids, then verify evidence and create the next one.
    //
    // Existing reviews used to be counted from listTasks({ limit: 100 }): once a
    // project held more than 100 tasks, older reviews fell out of that window,
    // the next sequence number repeated an existing id, and task_start reset
    // that finished review -- the dcp2 azure-smoke-e2e-loop-4 runaway (11
    // cycles, 2026-09-24). Review ids are deterministic, so look each one up
    // exactly, and never beyond the cap.
    for (const candidate of candidates) {
      if (this.settledImplementations.has(candidate.task_id)) {
        continue;
      }
      const existing = await findExistingReviews(this.runtimeClient, candidate);
      if (existing.kind === "active") {
        continue;
      }
      // A finished review that carries a verdict has settled this
      // implementation: act on the verdict, and never ask for another review.
      // record_review_verdict completes a review atomically, so the
      // Coordinator never sees it active and the dispatch-path follow-through
      // never ran -- on dcp2 azure-smoke-e2e-loop-5 got three reviews (one
      // rework request, two approvals) and was never moved on (2026-09-24).
      const verdict = existing.lastFinished ? reviewVerdictOf(existing.lastFinished) : undefined;
      if (existing.lastFinished && (verdict === REVIEW_VERDICT.approved || verdict === REVIEW_VERDICT.reworkRequested)) {
        await this.settleVerdict(candidate, existing.lastFinished, verdict);
        continue;
      }
      if (existing.kind === "cap_reached") {
        // Warn once per implementation per process, then only at debug: the
        // condition persists until an operator acts, and a warn every poll (10s)
        // buried everything else in the log (dcp2, 2026-09-24).
        const firstReport = !this.capReachedReported.has(candidate.task_id);
        this.capReachedReported.add(candidate.task_id);
        const capFields = {
          max_auto_reviews: MAX_AUTO_REVIEWS_PER_IMPLEMENTATION,
          project: candidate.project,
          reason:
            "Every allowed auto-created review for this implementation finished without "
            + "settling it. No further review is created; an operator must decide.",
          task_id: candidate.task_id,
        };
        if (firstReport) {
          log.warn("review_auto_dispatcher_cap_reached", capFields);
        } else {
          log.debug("review_auto_dispatcher_cap_reached", capFields);
        }
        continue;
      }

      let lifecycleReady: boolean;
      try {
        const teamState = await this.runtimeClient.getTaskTeamState({
          project: candidate.project,
          taskId: candidate.task_id,
        });
        lifecycleReady = teamState.lifecycleReadiness.ready;
      } catch (error) {
        log.warn("review_auto_dispatcher_team_state_failed", {
          error: errorMessageOrFallback(error, "unknown"),
          project: candidate.project,
          task_id: candidate.task_id,
        });
        continue;
      }

      if (!lifecycleReady) {
        log.debug("review_auto_dispatcher_evidence_not_ready", {
          project: candidate.project,
          task_id: candidate.task_id,
        });
        continue;
      }

      // Derive a deterministic, sequence-aware review task ID: the first
      // sequence number whose id does not exist yet.
      const sequence = existing.nextSequence;
      const reviewTaskId = reviewTaskIdFor(candidate.task_id, sequence);

      try {
        const reviewerHint = reviewerHintFromTask(candidate);
        await this.runtimeClient.startTask({
          ...(reviewerHint !== undefined ? { assignedTo: reviewerHint } : {}),
          context: {
            depends_on: [candidate.task_id],
            phase: TASK_PHASE.review,
            review_for: candidate.task_id,
          },
          project: candidate.project,
          source: this.options.coordinatorAgentId,
          status: TASK_STATUS.created,
          summary: reviewSummaryFor(candidate),
          taskId: reviewTaskId,
          ...(candidate.task_type !== undefined ? { taskType: candidate.task_type } : {}),
        });
        log.info("review_auto_dispatched", {
          implementation_task_id: candidate.task_id,
          project: candidate.project,
          review_task_id: reviewTaskId,
          ...(reviewerHint !== undefined ? { reviewer_hint: reviewerHint } : {}),
          sequence,
        });
      } catch (error) {
        // A 409-style conflict means the review task already exists
        // (created between our list call and now). Log at debug
        // level and continue — idempotent by design.
        const message = errorMessageOrFallback(error, "unknown");
        const isConflict = message.includes("409") || message.toLowerCase().includes("conflict")
          || message.toLowerCase().includes("already exists");
        if (isConflict) {
          log.debug("review_auto_dispatcher_already_exists", {
            project: candidate.project,
            review_task_id: reviewTaskId,
            task_id: candidate.task_id,
          });
        } else {
          log.warn("review_auto_dispatcher_start_failed", {
            error: message,
            project: candidate.project,
            review_task_id: reviewTaskId,
            task_id: candidate.task_id,
          });
        }
      }
    }
  }
}
