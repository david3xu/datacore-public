// Summarize task lifecycle events for agent-trace output.
import type { JsonObject } from "../json.ts";
import {
  compareOccurrenceTimes,
  epochMillisecondsToIso,
  occurredAt,
} from "./event-time.ts";
import { indexTaskEvents } from "./event-index.ts";
import type { RuntimeEvent } from "./event-normalization.ts";
import {
  agentEventView,
  readTrimmedContextString,
  taskIdFromContext,
  type AgentEventView,
} from "./event-normalization.ts";

interface TaskSummaryEventView extends AgentEventView {
  readonly event: RuntimeEvent;
  readonly occurredAt: number | undefined;
}

/**
 * Per-task summary: the agents involved, the verdict if any, and the order of
 * lifecycle events. This makes a bundle readable without replaying the raw log.
 */
export function summariseTasks(
  events: readonly RuntimeEvent[],
  eventIndex = indexTaskEvents(events),
): readonly JsonObject[] {
  const byTask = eventIndex.byTaskId;
  const viewCache = new Map<RuntimeEvent, TaskSummaryEventView>();
  const viewOf = (event: RuntimeEvent): TaskSummaryEventView => {
    const cached = viewCache.get(event);
    if (cached) return cached;
    const view = {
      ...agentEventView(event, eventIndex.effectiveViewsByEvent.get(event)),
      event,
      occurredAt: occurredAt(event),
    } satisfies TaskSummaryEventView;
    viewCache.set(event, view);
    return view;
  };

  const summaries: JsonObject[] = [];
  for (const [taskId, taskEvents] of byTask) {
    const ordered = taskEvents
      .map((event, index) => ({ ...viewOf(event), index }))
      .sort((left, right) => {
        return compareOccurrenceTimes(left.occurredAt, right.occurredAt) || left.index - right.index;
      });
    const relatedVerdicts = eventIndex.reviewVerdictsByReviewedTask.get(taskId) ?? [];
    const agents = new Set<string>();
    const reviewTaskIds = new Set<string>();
    const timeline: JsonObject[] = [];
    let reviewFor: string | undefined;
    let reworkOf: string | undefined;
    let earliest: number | undefined;
    let latest: number | undefined;
    let verdictView: TaskSummaryEventView | undefined;
    let latestVerdictAt = Number.NEGATIVE_INFINITY;
    const considerVerdict = (view: TaskSummaryEventView): void => {
      const time = view.occurredAt ?? 0;
      if (verdictView === undefined || time > latestVerdictAt) {
        verdictView = view;
        latestVerdictAt = time;
      }
    };
    for (const view of ordered) {
      if (view.agent !== undefined) agents.add(view.agent);
      if (view.type === "task_review_verdict") considerVerdict(view);
      reviewFor ??= readTrimmedContextString(view.context, "review_for");
      reworkOf ??= readTrimmedContextString(view.context, "rework_of");
      if (view.occurredAt !== undefined) {
        earliest ??= view.occurredAt;
        latest = view.occurredAt;
      }
      const { event, agent, occurredAt: occurred, type } = view;
      timeline.push({
        at: occurred === undefined ? event.timestamp : epochMillisecondsToIso(occurred),
        by: event.source,
        // Attribution can differ from the event author for infrastructure dispatches.
        agent: agent ?? null,
        ...(type !== event.type ? { stored_at: event.timestamp, stored_type: event.type } : {}),
        type,
      });
    }
    for (const event of relatedVerdicts) {
      const view = viewOf(event);
      considerVerdict(view);
      const reviewTaskId = taskIdFromContext(view.context);
      if (reviewTaskId !== undefined) reviewTaskIds.add(reviewTaskId);
    }
    // Build the window from when work happened, not from migration replay time.
    const firstSeen = earliest !== undefined
      ? epochMillisecondsToIso(earliest)
      : ordered[0]?.event.timestamp;
    const lastSeen = latest !== undefined
      ? epochMillisecondsToIso(latest)
      : ordered[ordered.length - 1]?.event.timestamp;

    summaries.push({
      agents: [...agents].sort(),
      event_count: ordered.length,
      first_seen: firstSeen,
      last_seen: lastSeen,
      ...(reworkOf ? { rework_of: reworkOf.trim() } : {}),
      ...(reviewFor ? { review_for: reviewFor } : {}),
      review_verdict: verdictView?.context?.review_verdict ?? null,
      review_task_ids: [...reviewTaskIds].sort(),
      task_id: taskId,
      timeline,
    });
  }
  return summaries.sort((a, b) => String(a.first_seen).localeCompare(String(b.first_seen)));
}
