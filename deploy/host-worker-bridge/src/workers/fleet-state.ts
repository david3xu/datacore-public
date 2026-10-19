// Publishes the bridge's local worker registry and presence snapshots to Runtime.
import { readFileSync } from "node:fs";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import {
  WORKER_FLEET_STATE_KIND_PRESENCE,
  WORKER_FLEET_STATE_KIND_REGISTRY,
  type WorkerFleetStateKind,
} from "@datacore/runtime-contracts/worker-fleet-state";
import { createComponentLogger } from "@datacore/workspace-tooling/structured-log";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { publishWorkerFleetState as publishRuntimeWorkerFleetState } from "@datacore/worker-runtime";

interface FleetStateConfig {
  readonly presencePath: string;
  readonly runtimeToken?: string;
  readonly runtimeUrl?: string;
  readonly workerRegistryPath: string;
}

const fleetStateLog = createComponentLogger("host-worker-bridge");

interface RegistryWorkerEntry {
  readonly agent_id: string;
}

export function readWorkerRegistry(path: string): readonly RegistryWorkerEntry[] {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!isJsonObject(parsed)) return [];
    const workers = parsed.workers;
    if (!Array.isArray(workers)) return [];
    return workers.flatMap((entry): RegistryWorkerEntry[] => {
      if (!isJsonObject(entry)) return [];
      const agentId = String(entry.agent_id || "").trim();
      return agentId ? [{ agent_id: agentId }] : [];
    });
  } catch {
    return [];
  }
}

/** Sends one locally persisted fleet-state snapshot to Runtime. */
export async function publishWorkerFleetState(
  kind: WorkerFleetStateKind,
  payload: Record<string, unknown>,
  config: FleetStateConfig,
): Promise<void> {
  if (!config.runtimeUrl || !config.runtimeToken) return;

  try {
    const status = await publishRuntimeWorkerFleetState(kind, payload, config);
    if (status !== undefined && (status < 200 || status >= 300)) {
      fleetStateLog.warn("worker_fleet_state_publish_rejected", { kind, status });
    }
  } catch (error) {
    fleetStateLog.warn("worker_fleet_state_publish_failed", {
      detail: errorMessage(error),
      kind,
    });
  }
}

/** Publishes the registry and presence files exactly as their local gates read them. */
export async function publishFleetStateSnapshot(config: FleetStateConfig): Promise<void> {
  if (!config.runtimeUrl || !config.runtimeToken) return;

  for (const [kind, path] of [
    [WORKER_FLEET_STATE_KIND_PRESENCE, config.presencePath],
    [WORKER_FLEET_STATE_KIND_REGISTRY, config.workerRegistryPath],
  ] as const) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
      if (isJsonObject(parsed)) {
        await publishWorkerFleetState(kind, parsed, config);
      }
    } catch {
      // Missing or unreadable local snapshots are handled by their file writers.
    }
  }
}
