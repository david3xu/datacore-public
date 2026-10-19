import { createComponentLogger } from "@datacore/workspace-tooling/structured-log";
import type { DispatchIntentPollerConfig } from "./types";

const log = createComponentLogger("host-worker-bridge");
const DEFAULT_POLL_INTERVAL_MS = 15_000;
const MIN_POLL_INTERVAL_MS = 1_000;

export function loadDispatchIntentPollerConfig(
  env: Record<string, string | undefined>,
): DispatchIntentPollerConfig {
  const runtimeUrl = (env.DATACORE_RUNTIME_URL ?? "").trim().replace(/\/+$/, "");
  const runtimeToken = (env.DATACORE_RUNTIME_BEARER_TOKEN ?? "").trim();
  const project = (env.DATACORE_WORKER_BRIDGE_POLL_PROJECT ?? "").trim();
  const rawInterval = (env.DATACORE_WORKER_BRIDGE_POLL_INTERVAL_MS ?? "").trim();

  let intervalMs = DEFAULT_POLL_INTERVAL_MS;
  if (rawInterval.length > 0) {
    const parsed = Number.parseInt(rawInterval, 10);
    if (Number.isInteger(parsed) && parsed >= MIN_POLL_INTERVAL_MS) {
      intervalMs = parsed;
    } else {
      log.warn("dispatch_intent_poll_interval_invalid", {
        fallback_ms: DEFAULT_POLL_INTERVAL_MS,
        min_ms: MIN_POLL_INTERVAL_MS,
        raw_value: rawInterval,
      });
    }
  }

  // Polling stays opt-in and requires credentials plus an explicit source
  // identity, so outcome writes cannot fail after a worker has already spawned.
  const requested =
    (env.DATACORE_WORKER_BRIDGE_POLL_ENABLED ?? "").trim() === "true";
  const sourceAgentId = (env.DATACORE_WORKER_BRIDGE_AGENT_ID ?? "").trim();
  const servedAgents = (env.DATACORE_WORKER_BRIDGE_SERVED_AGENTS ?? "")
    .split(",")
    .map((agent) => agent.trim())
    .filter((agent) => agent.length > 0);

  return {
    enabled:
      requested &&
      runtimeUrl.length > 0 &&
      runtimeToken.length > 0 &&
      sourceAgentId.length > 0,
    intervalMs,
    project: project.length > 0 ? project : undefined,
    runtimeToken,
    runtimeUrl,
    ...(servedAgents.length > 0 ? { servedAgents } : {}),
    sourceAgentId,
  };
}
