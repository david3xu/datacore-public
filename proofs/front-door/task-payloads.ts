import type { CliArgs, JsonObject } from "./common";
import { environmentValue, optional, required } from "./common";

function lifecycleContext(values: CliArgs, keys: readonly string[] = ["phase", "review-for", "decision-ref"]): JsonObject | undefined {
  const context: JsonObject = {};
  for (const key of keys) {
    const value = optional(values, key);
    if (value) context[key.replaceAll("-", "_")] = value;
  }
  return Object.keys(context).length > 0 ? context : undefined;
}

function requestedAssignee(values: CliArgs): string | undefined {
  const envName = optional(values, "requested-assigned-to-env");
  return optional(values, "requested-assigned-to") ?? (envName ? environmentValue(envName) : undefined);
}

export function seedTaskPayload(values: CliArgs): JsonObject {
  const payload: JsonObject = {
    project: required(values, "project"),
    source: required(values, "source"),
    summary: required(values, "summary"),
    task_id: required(values, "task-id"),
    assigned_to: required(values, "assigned-to"),
  };
  const context = lifecycleContext(values);
  if (context) payload.context = context;
  return payload;
}

export function startTaskPayload(values: CliArgs): JsonObject {
  const payload: JsonObject = {
    source: required(values, "source"),
    summary: required(values, "summary"),
    task_id: required(values, "task-id"),
    assigned_to: optional(values, "assigned-to") ?? environmentValue(required(values, "assigned-to-env")),
    project: required(values, "project"),
  };
  const status = optional(values, "status");
  const taskType = optional(values, "task-type");
  const context = lifecycleContext(values);
  if (status) payload.status = status;
  if (taskType) payload.task_type = taskType;
  if (context) payload.context = context;
  return payload;
}

export function requestActionPayload(values: CliArgs): JsonObject {
  const payload: JsonObject = {
    action: required(values, "action"),
    source: required(values, "source"),
    task_id: required(values, "task-id"),
    project: required(values, "project"),
  };
  const assignedTo = requestedAssignee(values);
  if (assignedTo) payload.requested_assigned_to = assignedTo;
  return payload;
}

export function teamStatePayload(values: CliArgs): JsonObject {
  return { project: required(values, "project"), task_id: required(values, "task-id") };
}

export function updateTaskPayload(values: CliArgs): JsonObject {
  const payload: JsonObject = {
    task_id: required(values, "task-id"),
    source: required(values, "source"),
    status: required(values, "status"),
    content: required(values, "content"),
    project: required(values, "project"),
  };
  const context = lifecycleContext(values, ["phase", "review-for"]);
  if (context) payload.context = context;
  return payload;
}

export function reviewVerdictPayload(values: CliArgs): JsonObject {
  return {
    content: required(values, "content"),
    evidence: required(values, "evidence").split(",").map((value) => value.trim()).filter(Boolean),
    project: required(values, "project"),
    source: required(values, "source"),
    task_id: required(values, "task-id"),
    verdict: required(values, "verdict"),
  };
}
