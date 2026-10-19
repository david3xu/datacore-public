import { RUNTIME_AUTH_RESOLVE_PATH } from "@datacore/runtime-contracts";
import { isJsonObject } from "@datacore/runtime-contracts/json";

import {
  parseRuntimeHttpJsonBody,
  readWorkerRuntimeHttpJson,
  runtimeBearerHeaders,
  runtimeTarget,
} from "./runtime-http.ts";

/** Resolve the bridge token before startup so later Runtime writes have a known identity. */
export async function resolveWorkerRuntimeIdentity(
  runtimeUrl: string,
  runtimeToken: string,
): Promise<string> {
  const target = runtimeTarget(runtimeUrl, RUNTIME_AUTH_RESOLVE_PATH);
  const response = await readWorkerRuntimeHttpJson(target.href, {
    headers: runtimeBearerHeaders(runtimeToken),
    timeoutMs: 5000,
  });
  if (response.status < 200 || response.status >= 300) {
    throw new Error(
      `Runtime auth resolve returned HTTP ${response.status}: ${response.bodyText.slice(0, 200)}`,
    );
  }

  const payload = parseRuntimeHttpJsonBody(response.bodyText);
  if (
    !isJsonObject(payload)
    || typeof payload.authenticated_agent_id !== "string"
    || !payload.authenticated_agent_id.trim()
  ) {
    throw new Error("Runtime auth resolve response omitted authenticated_agent_id.");
  }
  return payload.authenticated_agent_id.trim();
}
