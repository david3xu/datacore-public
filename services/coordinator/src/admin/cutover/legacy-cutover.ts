import type { RuntimeEventEnvelope } from "../../runtime/client.js";

const EVENT_TYPES = new Set([
  "coordination_claimed",
  "coordination_dispatched",
  "coordination_failed",
  "coordination_escalated",
  "task_block",
  "task_complete",
  "task_fail",
]);

export interface LegacyFallbackRecord {
  readonly detail?: string;
  readonly occurredAt: string;
  readonly source?: string;
}

export interface DailyCutoverSummary {
  readonly claimed: number;
  readonly completed: number;
  readonly date: string;
  readonly dispatched: number;
  readonly escalated: number;
  readonly failed: number;
  readonly uniqueTaskCount: number;
}

export interface LegacyCutoverReport {
  readonly daily: readonly DailyCutoverSummary[];
  readonly fallbackCount: number;
  readonly latestDispatchDate?: string;
  readonly longestDispatchStreak: number;
  readonly minConsecutiveDays: number;
  readonly recentDispatchStreak: number;
  readonly terminalTaskCount: number;
  readonly totalDispatches: number;
  readonly totalTasksSeen: number;
  readonly verdict: "not_ready" | "ready";
  readonly window: {
    readonly since?: string;
    readonly until?: string;
  };
}

export interface BuildLegacyCutoverReportInput {
  readonly events: readonly RuntimeEventEnvelope[];
  readonly fallbackRecords?: readonly LegacyFallbackRecord[];
  readonly minConsecutiveDays?: number;
  readonly since?: string;
  readonly until?: string;
}

interface DailyAccumulator {
  claimed: number;
  completed: number;
  dispatched: number;
  escalated: number;
  failed: number;
  taskIds: Set<string>;
}

function eventDate(timestamp: string): string {
  return timestamp.slice(0, 10);
}

function eventTaskId(event: RuntimeEventEnvelope): string {
  const taskId = event.context?.work_id ?? event.context?.task_id;
  if (typeof taskId === "string" && taskId.trim()) {
    return taskId;
  }
  return event.eventId;
}

function createDailyAccumulator(): DailyAccumulator {
  return {
    claimed: 0,
    completed: 0,
    dispatched: 0,
    escalated: 0,
    failed: 0,
    taskIds: new Set<string>(),
  };
}

function dateToUtcEpochDay(date: string): number {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return Math.floor(parsed.getTime() / 86_400_000);
}

function computeDispatchStreaks(dispatchDates: readonly string[]): {
  readonly latestDispatchDate?: string;
  readonly longest: number;
  readonly recent: number;
} {
  if (dispatchDates.length === 0) {
    return {
      latestDispatchDate: undefined,
      longest: 0,
      recent: 0,
    };
  }

  const uniqueDates = [...new Set(dispatchDates)].sort();
  let longest = 1;
  let running = 1;

  for (let index = 1; index < uniqueDates.length; index += 1) {
    const previousDate = uniqueDates[index - 1];
    const currentDate = uniqueDates[index];
    if (previousDate === undefined || currentDate === undefined) continue;
    const previous = dateToUtcEpochDay(previousDate);
    const current = dateToUtcEpochDay(currentDate);
    if (current - previous === 1) {
      running += 1;
    } else {
      running = 1;
    }
    if (running > longest) {
      longest = running;
    }
  }

  return {
    latestDispatchDate: uniqueDates[uniqueDates.length - 1],
    longest,
    recent: running,
  };
}

function inWindow(timestamp: string, since?: string, until?: string): boolean {
  if (since && timestamp < since) {
    return false;
  }
  if (until && timestamp > until) {
    return false;
  }
  return true;
}

export function buildLegacyCutoverReport(
  input: BuildLegacyCutoverReportInput,
): LegacyCutoverReport {
  const minConsecutiveDays = input.minConsecutiveDays ?? 7;
  const daily = new Map<string, DailyAccumulator>();
  const taskIds = new Set<string>();
  let terminalTaskCount = 0;
  let totalDispatches = 0;

  for (const event of input.events) {
    if (!EVENT_TYPES.has(event.type)) {
      continue;
    }
    if (!inWindow(event.timestamp, input.since, input.until)) {
      continue;
    }

    const date = eventDate(event.timestamp);
    const bucket = daily.get(date) ?? createDailyAccumulator();
    const taskId = eventTaskId(event);
    taskIds.add(taskId);
    bucket.taskIds.add(taskId);

    switch (event.type) {
      case "coordination_claimed":
        bucket.claimed += 1;
        break;
      case "coordination_dispatched":
        bucket.dispatched += 1;
        totalDispatches += 1;
        break;
      case "coordination_failed":
      case "task_fail":
        bucket.failed += 1;
        terminalTaskCount += 1;
        break;
      case "coordination_escalated":
      case "task_block":
        bucket.escalated += 1;
        terminalTaskCount += 1;
        break;
      case "task_complete":
        bucket.completed += 1;
        terminalTaskCount += 1;
        break;
      default:
        break;
    }

    daily.set(date, bucket);
  }

  const fallbackCount = (input.fallbackRecords ?? []).filter((record) =>
    inWindow(record.occurredAt, input.since, input.until),
  ).length;

  const summaries: DailyCutoverSummary[] = [];
  const dispatchDates: string[] = [];
  let taskHealthIsClean = true;
  const orderedDays = [...daily.entries()].sort(([left], [right]) => left.localeCompare(right));
  for (const [date, bucket] of orderedDays) {
    const summary: DailyCutoverSummary = {
      claimed: bucket.claimed,
      completed: bucket.completed,
      date,
      dispatched: bucket.dispatched,
      escalated: bucket.escalated,
      failed: bucket.failed,
      uniqueTaskCount: bucket.taskIds.size,
    };
    summaries.push(summary);
    if (summary.dispatched > 0) dispatchDates.push(summary.date);
    if (summary.failed !== 0 || summary.escalated !== 0) taskHealthIsClean = false;
  }

  const streaks = computeDispatchStreaks(dispatchDates);

  return {
    daily: summaries,
    fallbackCount,
    latestDispatchDate: streaks.latestDispatchDate,
    longestDispatchStreak: streaks.longest,
    minConsecutiveDays,
    recentDispatchStreak: streaks.recent,
    terminalTaskCount,
    totalDispatches,
    totalTasksSeen: taskIds.size,
    verdict:
      streaks.recent >= minConsecutiveDays && fallbackCount === 0 && taskHealthIsClean
        ? "ready"
        : "not_ready",
    window: {
      ...(input.since ? { since: input.since } : {}),
      ...(input.until ? { until: input.until } : {}),
    },
  };
}
