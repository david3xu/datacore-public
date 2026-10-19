import { isRuntimeTaskEventType } from "./event-schemas.ts";
import { isPlainJsonObject } from "./json.ts";

const TOP_LEVEL_STRING_FIELDS = ["content", "project", "source", "type"] as const;
const TASK_CONTEXT_STRING_FIELDS = [
  "assigned_to",
  "decision_ref",
  "parent_task_id",
  "phase",
  "review_verdict",
  "review_for",
  "rework_of",
  "status",
  "summary",
  "task_id",
  "task_type",
] as const;
const TASK_CONTEXT_STRING_ARRAY_FIELDS = [
  "depends_on",
  "evidence",
  "required_evidence",
] as const;
/** Match Runtime envelope normalization before validating or storing an event. */
export function normalizeRuntimeEventPayload(
  rawPayload: Record<string, unknown>,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rawPayload)) {
    if (value !== undefined) payload[key] = value;
  }

  for (const field of TOP_LEVEL_STRING_FIELDS) {
    const value = payload[field];
    if (typeof value === "string") payload[field] = value.trim();
  }

  if (
    !isRuntimeTaskEventType(payload.type) ||
    !isPlainJsonObject(payload.context)
  ) {
    return payload;
  }

  const context = { ...payload.context };
  for (const field of TASK_CONTEXT_STRING_FIELDS) {
    const value = context[field];
    if (typeof value === "string") context[field] = value.trim();
  }
  for (const field of TASK_CONTEXT_STRING_ARRAY_FIELDS) {
    const values = context[field];
    if (Array.isArray(values)) {
      context[field] = values.map((value) =>
        typeof value === "string" ? value.trim() : value,
      );
    }
  }

  payload.context = context;
  return payload;
}
