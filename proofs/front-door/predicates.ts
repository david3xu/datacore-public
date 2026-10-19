import type { JsonObject } from "./common";
import { contextOf, environmentValue, matchingEvents, objectArray, reviewerIsolationReason } from "./common";

export function matchesTaskStatus(payload: JsonObject, taskId: string, expectedStatus: string, expectedPhase = ""): boolean {
  const tasks = objectArray(payload.tasks);
  const task = tasks[0];
  return !!task && task.task_id === taskId && task.status === expectedStatus && (!expectedPhase || task.phase === expectedPhase);
}

export function matchesPositiveEvents(payload: JsonObject, taskId: string, reviewAgent = environmentValue("REVIEW_AGENT")): boolean {
  const matched = matchingEvents(objectArray(payload.events), taskId);
  const types = new Set(matched.map((event) => event.type));
  for (const eventType of ["task_action_request", "coordination_claimed", "coordination_dispatched", "task_update"]) {
    if (!types.has(eventType)) return false;
  }
  const action = matched.find((event) => event.type === "task_action_request");
  const actionContext = action ? contextOf(action) : {};
  if (actionContext.action !== "delegate" || actionContext.requested_assigned_to !== reviewAgent) return false;
  const dispatch = matched.find((event) => event.type === "coordination_dispatched");
  if (!dispatch || contextOf(dispatch).target_agent !== reviewAgent) return false;
  return [...matched].reverse().some((event) => event.type === "task_update" && contextOf(event).status === "in_progress");
}

export function matchesNegativeEvents(payload: JsonObject, taskId: string): boolean {
  const matched = matchingEvents(objectArray(payload.events), taskId);
  const types = new Set(matched.map((event) => event.type));
  for (const eventType of ["task_action_request", "coordination_claimed", "coordination_escalated"]) {
    if (!types.has(eventType)) return false;
  }
  const action = matched.find((event) => event.type === "task_action_request");
  if (!action || contextOf(action).action !== "review") return false;
  const escalated = matched.find((event) => event.type === "coordination_escalated");
  return !!escalated && String(contextOf(escalated).escalation_reason ?? "").includes(reviewerIsolationReason);
}

export function matchesGatewayUsageEvent(payload: JsonObject, requestId: string, taskId: string, phase: string): boolean {
  const usage = objectArray(payload.events).find((event) => event.type === "gateway_usage_recorded" && contextOf(event).request_id === requestId);
  if (!usage) return false;
  const context = contextOf(usage);
  return context.task_id === taskId && context.phase === phase;
}
