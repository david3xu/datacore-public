import { isJsonObject, type JsonObject } from "@datacore/runtime-contracts/json";
import { readOptionalString } from "@datacore/lifecycle-vocabulary";

export function eventId(event: JsonObject): string | undefined {
  return readOptionalString(event.event_id) || readOptionalString(event.eventId);
}

export function eventContext(event: JsonObject): JsonObject {
  const context = event.context;
  return isJsonObject(context) ? context : {};
}

export function eventTimestamp(event: JsonObject): string {
  return readOptionalString(event.timestamp) || "";
}
