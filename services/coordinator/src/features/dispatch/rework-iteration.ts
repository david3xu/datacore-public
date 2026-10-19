/**
 * Wave-1 Gap 5 helpers.
 *
 * Overlap audit (2026-06-13):
 * - CoordinationEscalationWatchdog: orthogonal — requeues blocked routine-tier
 *   workers after capability_ceiling; does not count review rework cycles.
 * - resume_rework_flow: does not increment iterations; only resumes execution.
 * - Single counting source: review-followthrough on rework_requested verdicts
 *   via task_review_verdict events (not rework_of chain length).
 */

import type { RuntimeEventEnvelope } from "../../runtime/client.js";
import { readContextString, REVIEW_VERDICT } from "@datacore/lifecycle-vocabulary";
import { isJsonObject } from "@datacore/runtime-client/coordinator-contracts";

/**
 * Wave-1 Gap 5: count prior rework_requested verdicts recorded against
 * an implementation task. Used to decide whether the next rework cycle
 * should escalate to a design task instead of returning to rework.
 */
export function countReworkRequestedVerdictsForImplementation(input: {
  readonly events: readonly RuntimeEventEnvelope[];
  readonly implementationTaskId: string;
}): number {
  let count = 0;
  for (const event of input.events) {
    if (event.type !== "task_review_verdict") {
      continue;
    }
    if (readContextString(event.context, "review_for") !== input.implementationTaskId) {
      continue;
    }
    if (readContextString(event.context, "review_verdict") !== REVIEW_VERDICT.reworkRequested) {
      continue;
    }
    count += 1;
  }
  return count;
}

/**
 * Deterministic design-escalation task id for a given implementation
 * task and escalation sequence (1-based).
 */
export function designEscalationTaskIdFor(
  implementationTaskId: string,
  sequence: number,
): string {
  const lifecyclePrefix = "lifecycle-impl-";
  const base = implementationTaskId.startsWith(lifecyclePrefix)
    ? `lifecycle-design-${implementationTaskId.slice(lifecyclePrefix.length)}`
    : `${implementationTaskId}-design`;
  return sequence <= 1 ? base : `${base}-${sequence}`;
}

export function shouldEscalateReworkToDesign(input: {
  readonly limit: number;
  readonly reworkCount: number;
}): boolean {
  return input.reworkCount > input.limit;
}

/** Where the next rework would sit in the chain that started at `root`. */
export interface ReworkChainPosition {
  /** The original implementation the chain started from. */
  readonly root: string;
  /** 1 for the first rework of `root`, 2 for a rework of that rework, ... */
  readonly depth: number;
}

/**
 * Each rework task is reviewed on its own, so its review's review_for is the
 * rework task and a count keyed on review_for starts again at every hop. The
 * chain is carried instead on the rework's own task_start, as
 * metadata.coordinator_rework.{chain_root, chain_depth} (written by
 * forkReworkTask): a rework of a rework continues its parent's chain.
 */
export function nextReworkChainPosition(reviewed: {
  readonly events?: readonly { readonly type?: string; readonly context?: Record<string, unknown> }[];
  readonly task_id: string;
}): ReworkChainPosition {
  const start = reviewed.events?.find((event) => event.type === "task_start");
  const metadata = start?.context?.metadata;
  const rework = isJsonObject(metadata)
    ? metadata.coordinator_rework
    : undefined;
  if (isJsonObject(rework)) {
    const { chain_root: root, chain_depth: depth } = rework;
    if (
      typeof root === "string" &&
      root.length > 0 &&
      typeof depth === "number" &&
      Number.isInteger(depth) &&
      depth >= 1
    ) {
      return { depth: depth + 1, root };
    }
  }
  return { depth: 1, root: reviewed.task_id };
}
