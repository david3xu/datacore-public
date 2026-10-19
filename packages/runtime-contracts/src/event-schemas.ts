import {
  RUNTIME_GRAPH_EVENT_TYPES,
  RUNTIME_TASK_EVENT_TYPES,
} from "../generated/event-schema-assets.ts";

export * from "../generated/event-schema-assets.ts";

const GRAPH_EVENT_TYPE_SET: ReadonlySet<string> = new Set(RUNTIME_GRAPH_EVENT_TYPES);
const TASK_EVENT_TYPE_SET: ReadonlySet<string> = new Set(RUNTIME_TASK_EVENT_TYPES);

export function isRuntimeGraphEventType(
  value: unknown,
): value is (typeof RUNTIME_GRAPH_EVENT_TYPES)[number] {
  return typeof value === "string" && GRAPH_EVENT_TYPE_SET.has(value);
}

export function isRuntimeTaskEventType(
  value: unknown,
): value is (typeof RUNTIME_TASK_EVENT_TYPES)[number] {
  return typeof value === "string" && TASK_EVENT_TYPE_SET.has(value);
}

/** Task-timeline family, matching Runtime's task-history filter, including future prefixes. */
export function isTaskScopedWorkflowEventType(value: string): boolean {
  return value.startsWith("task_") || value.startsWith("coordination_");
}
