import {
  WORKER_LIVENESS_STATE,
} from "@datacore/lifecycle-vocabulary";

import type { PresenceWorker, WorkerView } from "./types.js";

const DEFAULT_HEARTBEAT_STALE_AFTER_SECONDS = 120;

/**
 * Pure staleness predicate. Reusable by the eviction pass without pulling
 * in the full liveness response shape.
 */
export function isStale(lastHeartbeatAt: string | undefined, staleAfterSeconds: number, now: Date): boolean {
  if (!lastHeartbeatAt) return false;
  const ageMs = now.getTime() - Date.parse(lastHeartbeatAt);
  return ageMs > staleAfterSeconds * 1000;
}

export function livenessFromPresence(
  worker: PresenceWorker,
): Pick<
  WorkerView,
  "lastHeartbeatAt" | "live" | "livenessReason" | "livenessState" | "staleAfterSeconds"
> {
  const staleAfterSeconds = worker.staleAfterSeconds ?? DEFAULT_HEARTBEAT_STALE_AFTER_SECONDS;
  if (worker.invalidHeartbeatAt) {
    return {
      live: false,
      livenessReason: "Launcher presence reported an invalid heartbeat timestamp.",
      livenessState: WORKER_LIVENESS_STATE.heartbeatInvalid,
      staleAfterSeconds,
    };
  }

  if (!worker.lastHeartbeatAt) {
    return {
      live: true,
      livenessReason: "Launcher presence is active, but no heartbeat has been reported by this presence contract.",
      livenessState: WORKER_LIVENESS_STATE.launcherHint,
    };
  }

  const stale = isStale(worker.lastHeartbeatAt, staleAfterSeconds, new Date());

  return {
    lastHeartbeatAt: worker.lastHeartbeatAt,
    live: !stale,
    livenessReason: stale
      ? `Last worker heartbeat is older than ${staleAfterSeconds} seconds.`
      : `Worker heartbeat is fresh within ${staleAfterSeconds} seconds.`,
    livenessState: stale
      ? WORKER_LIVENESS_STATE.heartbeatStale
      : WORKER_LIVENESS_STATE.heartbeatLive,
    staleAfterSeconds,
  };
}
