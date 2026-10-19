import type { StoredEvent } from "../../src/platform/events/envelope.ts";

export function statusForEvent(event: StoredEvent): string {
  if (typeof event.context?.status === "string" && event.context.status.trim()) {
    return event.context.status.trim();
  }

  switch (event.type) {
    case "task_start":
      return "created";
    case "task_complete":
      return "completed";
    case "task_block":
      return "blocked";
    case "task_fail":
      return "failed";
    default:
      return "in_progress";
  }
}

export function latestNonEmptyTaskContextString(
  events: readonly StoredEvent[],
  key: string,
): string | undefined {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const value = events[index]?.context?.[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value;
    }
  }

  return undefined;
}
