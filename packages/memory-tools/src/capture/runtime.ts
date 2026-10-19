import type { JsonObject } from "@datacore/runtime-contracts/json";
import { RUNTIME_EVENTS_PATH } from "@datacore/runtime-contracts/runtime-http-paths";
import { normalizeRuntimeUrl } from "../shared/runtime-url.ts";
import { postJson } from "../shared/runtime-client.ts";

export async function postEvent(runtimeUrl: string, token: string | undefined, event: JsonObject, timeout: number): Promise<JsonObject> {
  return postJson(`${normalizeRuntimeUrl(runtimeUrl)}${RUNTIME_EVENTS_PATH}`, token, event, timeout);
}
