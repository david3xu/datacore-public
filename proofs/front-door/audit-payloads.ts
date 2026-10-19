import type { CliArgs, JsonObject } from "./common";
import { required } from "./common";

export function logEventPayload(values: CliArgs): JsonObject {
  return {
    source: required(values, "source"),
    project: required(values, "project"),
    type: required(values, "type"),
    content: required(values, "content"),
    context: {
      memory_kind: required(values, "memory-kind"),
      phase: required(values, "phase"),
      task_id: required(values, "task-id"),
    },
  };
}

export function gatewayRequestPayload(values: CliArgs): JsonObject {
  return {
    input: "Record governed lifecycle usage for close-stage proof.",
    model: "gpt-4o-mini",
    project: required(values, "project"),
    provider: "openai-compatible",
    request_id: required(values, "request-id"),
    context: { phase: required(values, "phase"), task_id: required(values, "task-id") },
  };
}
