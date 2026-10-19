// Worker-session Runtime reads. Owns the transport for listing worker
// sessions from the Runtime HTTP API so deploy adapters (the host
// worker bridge) never own Runtime endpoint knowledge (deployTopology
// boundary). Callers keep the POLICY — which sessions count as
// resumable for which dispatch — and this module keeps the WIRE.
import { RUNTIME_WORKER_SESSIONS_PATH } from "@datacore/runtime-contracts";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import { arrayOrEmpty } from "@datacore/workspace-tooling/json";

import {
  parseRuntimeHttpJsonBody,
  readWorkerRuntimeHttpJson,
  runtimeBearerHeaders,
  runtimeTarget,
  runtimeTimeoutMs,
} from "./runtime-http.ts";

interface ListWorkerSessionsInput {
  readonly project: string;
  readonly runtimeToken: string;
  readonly runtimeUrl: string;
  /**
   * When set, forwarded as the `task_id` query parameter so the
   * Runtime narrows server-side. Callers applying broader session
   * scopes (feature/project reuse) omit it and filter client-side.
   */
  readonly taskId?: string;
  /**
   * Lookup budget in seconds. Values below 1 are clamped to 1 so a
   * misconfigured tiny timeout cannot turn every lookup into an
   * instant abort. The historical bridge behavior.
   */
  readonly timeoutSeconds: number;
  /**
   * When set, narrows to one worker tool family. Omit when scanning
   * across tool families (for example handoff session→task resolution).
   */
  readonly tool?: string;
}

/**
 * Best-effort list of worker sessions from the Runtime. Returns [] on
 * ANY failure — timeout, connection error, non-200, malformed body —
 * because every caller treats "no sessions" and "could not look up"
 * identically: dispatch proceeds as a new session. A Runtime outage
 * must never block a dispatch.
 */
export async function listWorkerSessions(
  input: ListWorkerSessionsInput,
): Promise<readonly unknown[]> {
  const url = runtimeTarget(input.runtimeUrl, RUNTIME_WORKER_SESSIONS_PATH);
  if (input.tool) {
    url.searchParams.set("tool", input.tool);
  }
  if (input.taskId) {
    url.searchParams.set("task_id", input.taskId);
  }
  url.searchParams.set("project", input.project);

  try {
    const response = await readWorkerRuntimeHttpJson(url.toString(), {
      headers: runtimeBearerHeaders(input.runtimeToken),
      timeoutMs: runtimeTimeoutMs(input.timeoutSeconds),
    });
    if (response.status !== 200) {
      return [];
    }
    const data = parseRuntimeHttpJsonBody(response.bodyText);
    if (!isJsonObject(data)) return [];
    return arrayOrEmpty(data.sessions);
  } catch {
    return [];
  }
}
