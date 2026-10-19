import type { RuntimeTask, RuntimeTaskEvent } from "../runtime/client.js";

export const COORDINATION_RECOVERED_EVENT_TYPE = "coordination_recovered";

export const TASK_SIGNAL_EVENT_TYPES: ReadonlySet<string> = new Set([
  "task_block",
  "task_update",
]);

export function latestTaskEventOfTypes(
  task: RuntimeTask,
  types: ReadonlySet<string>,
): RuntimeTaskEvent | undefined {
  for (let index = task.events.length - 1; index >= 0; index -= 1) {
    const event = task.events[index];
    if (types.has(event.type)) return event;
  }
  return undefined;
}
