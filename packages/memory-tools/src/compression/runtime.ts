import { isJsonObject, type JsonObject } from "@datacore/runtime-contracts/json";
import { RUNTIME_EVENTS_PATH } from "@datacore/runtime-contracts/runtime-http-paths";
import { normalizeRuntimeUrl } from "../shared/runtime-url.ts";
import { requestJson } from "../shared/runtime-client.ts";
import type { CompressArgs } from "./types.ts";

export async function fetchEvents(args: CompressArgs): Promise<JsonObject[]> {
  const baseUrl = normalizeRuntimeUrl(args.runtime_url);
  const params = new URLSearchParams({ limit: String(args.limit) });
  if (args.project) params.set("project", args.project);
  if (args.source) params.set("source", args.source);
  if (args.type) params.set("type", args.type);
  const payload = await requestJson("GET", `${baseUrl}${RUNTIME_EVENTS_PATH}?${params.toString()}`, args.token, undefined, args.timeout);
  if (!Array.isArray(payload.events)) {
    throw new Error("Runtime events response did not include events array.");
  }
  return payload.events.filter((event): event is JsonObject => isJsonObject(event));
}
