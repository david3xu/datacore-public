import { asJsonObject, isJsonObject, type JsonObject } from "@datacore/runtime-contracts/json";

export type { JsonObject } from "@datacore/runtime-contracts/json";

export function parseJsonObject(text: string): JsonObject {
  return asJsonObject(JSON.parse(text), "Expected JSON object");
}

export function completedTaskMatches(payload: JsonObject, taskId: string): boolean {
  const tasks = Array.isArray(payload.tasks) ? payload.tasks : [];
  const task = tasks[0];
  return !!task && typeof task === "object" && !Array.isArray(task) && (task as JsonObject).task_id === taskId && (task as JsonObject).status === "completed";
}

export function assertGatewaySuccess(payload: JsonObject, requestId: string): void {
  if (payload.provider !== "openai-compatible") throw new Error("Expected openai-compatible gateway response.");
  if (payload.request_id !== requestId) throw new Error("Gateway response returned the wrong request_id.");
  if (typeof payload.output_text !== "string" || !payload.output_text.startsWith("stub:gpt-4o-mini:")) {
    throw new Error("Gateway response did not come from the stub provider.");
  }
}

export function assertPlatformEvents(payload: JsonObject, taskId: string, requestId: string): void {
  const events = Array.isArray(payload.events) ? payload.events.filter((event): event is JsonObject => !!event && typeof event === "object" && !Array.isArray(event)) : [];
  const hasEvent = (eventType: string, needle: string): boolean =>
    events.some((event) => {
      if (event.type !== eventType) return false;
      const context = isJsonObject(event.context) ? event.context : {};
      return context.task_id === needle || context.work_id === needle || context.request_id === needle;
    });
  const missing = [
    ["coordination_claimed", taskId],
    ["coordination_dispatched", taskId],
    ["task_complete", taskId],
    ["gateway_request_recorded", requestId],
    ["gateway_usage_recorded", requestId],
  ].filter(([eventType, needle]) => !hasEvent(eventType, needle));
  if (missing.length > 0) throw new Error(`Missing platform events: ${missing.map(([eventType, needle]) => `${eventType}:${needle}`).join(", ")}`);
}
