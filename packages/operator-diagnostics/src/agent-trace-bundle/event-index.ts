// Index normalized Runtime events by task and linked review relationship.
import { isTaskScopedWorkflowEventType } from "@datacore/runtime-contracts/event-schemas";
import { appendMapArrayValue } from "./collections.ts";
import {
  effectiveEventView,
  readTrimmedContextString,
  taskIdFromContext,
  type EffectiveEventView,
  type RuntimeEvent,
} from "./event-normalization.ts";

interface TaskEventIndex {
  readonly byTaskId: ReadonlyMap<string, readonly RuntimeEvent[]>;
  /** Sparse cache: only views that differ from the stored event need reuse. */
  readonly effectiveViewsByEvent: ReadonlyMap<RuntimeEvent, EffectiveEventView>;
  readonly reviewVerdictsByReviewedTask: ReadonlyMap<string, readonly RuntimeEvent[]>;
  readonly relatedReviewsByTaskId: ReadonlyMap<string, readonly RuntimeEvent[]>;
  readonly unassignedWorkflowEvents: readonly RuntimeEvent[];
}

/** Group task timelines and both summary/render review projections in one pass. */
export function indexTaskEvents(events: readonly RuntimeEvent[]): TaskEventIndex {
  const byTaskId = new Map<string, RuntimeEvent[]>();
  const effectiveViewsByEvent = new Map<RuntimeEvent, EffectiveEventView>();
  const reviewVerdictsByReviewedTask = new Map<string, RuntimeEvent[]>();
  const relatedReviewsByTaskId = new Map<string, RuntimeEvent[]>();
  const unassignedWorkflowEvents: RuntimeEvent[] = [];
  for (const event of events) {
    const effectiveView = effectiveEventView(event);
    if (
      effectiveView.context !== event.context
      || effectiveView.type !== event.type
      || effectiveView.preservedContextUnavailable
    ) {
      effectiveViewsByEvent.set(event, effectiveView);
    }
    const { context, type: effectiveType } = effectiveView;
    const taskId = taskIdFromContext(context);
    if (taskId) {
      appendMapArrayValue(byTaskId, taskId, event);
    } else if (isTaskScopedWorkflowEventType(effectiveType)) {
      unassignedWorkflowEvents.push(event);
    }

    if (effectiveType !== "task_review_verdict") continue;
    const reviewFor = readTrimmedContextString(context, "review_for");
    if (reviewFor) {
      appendMapArrayValue(reviewVerdictsByReviewedTask, reviewFor, event);
      if (taskId !== reviewFor) {
        appendMapArrayValue(relatedReviewsByTaskId, reviewFor, event);
      }
    }
  }
  return {
    byTaskId,
    effectiveViewsByEvent,
    relatedReviewsByTaskId,
    reviewVerdictsByReviewedTask,
    unassignedWorkflowEvents,
  };
}
