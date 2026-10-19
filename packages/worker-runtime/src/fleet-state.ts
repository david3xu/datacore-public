import {
  WORKER_FLEET_STATE_CONTRACT_V1,
  type WorkerFleetStateKind,
} from "@datacore/runtime-contracts/worker-fleet-state";
import { RUNTIME_WORKER_FLEET_STATE_PATH } from "@datacore/runtime-contracts/runtime-http-paths";

import {
  runtimeBearerHeaders,
  runtimeTarget,
  writeWorkerRuntimeHttpJson,
} from "./runtime-http.ts";

interface PublishWorkerFleetStateConnection {
  readonly runtimeToken?: string;
  readonly runtimeUrl?: string;
}

/** Publish one bridge-owned local snapshot and return the Runtime HTTP status. */
export async function publishWorkerFleetState(
  kind: WorkerFleetStateKind,
  payload: Record<string, unknown>,
  connection: PublishWorkerFleetStateConnection,
): Promise<number | undefined> {
  if (!connection.runtimeUrl || !connection.runtimeToken) return undefined;

  const target = runtimeTarget(connection.runtimeUrl, RUNTIME_WORKER_FLEET_STATE_PATH);
  const response = await writeWorkerRuntimeHttpJson(target.href, {
    headers: runtimeBearerHeaders(connection.runtimeToken),
    method: "POST",
    payload: {
      state: {
        ...payload,
        contract: WORKER_FLEET_STATE_CONTRACT_V1,
        generated_at: new Date().toISOString(),
        kind,
      },
    },
  });
  return response.status;
}
