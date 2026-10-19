import {
  WORKER_LIVENESS_STATE,
} from "@datacore/lifecycle-vocabulary";
import type {
  ListWorkersResult,
  PresenceWorker,
  RegistryWorker,
  WorkerStateFilter,
  WorkerView,
} from "./types.js";

export function buildWorkersMap(
  registryWorkers: readonly RegistryWorker[],
  presenceWorkers: readonly PresenceWorker[],
  livenessFromPresence: (worker: PresenceWorker) => Pick<WorkerView, "lastHeartbeatAt" | "live" | "livenessReason" | "livenessState" | "staleAfterSeconds">,
): Map<string, WorkerView> {
  const workers = new Map<string, WorkerView>();

  for (const worker of registryWorkers) {
    workers.set(worker.agentId, {
      agentId: worker.agentId,
      cli: worker.cli,
      live: false,
      livenessReason: "No launcher presence is currently recorded for this worker.",
      livenessState: WORKER_LIVENESS_STATE.notLive,
      modelAlias: worker.modelAlias,
      phases: [...worker.phases],
      registered: true,
    });
  }

  for (const worker of presenceWorkers) {
    const previous = workers.get(worker.agentId);
    const liveness = livenessFromPresence(worker);
    workers.set(worker.agentId, {
      agentId: worker.agentId,
      cli: worker.cli ?? previous?.cli,
      lastHeartbeatAt: liveness.lastHeartbeatAt,
      launcher: worker.launcher,
      live: liveness.live,
      liveSessionStartedAt: worker.liveSessionStartedAt,
      livenessReason: liveness.livenessReason,
      livenessState: liveness.livenessState,
      modelAlias: worker.modelAlias ?? previous?.modelAlias,
      phases: previous?.phases ?? [],
      registered: previous?.registered ?? false,
      staleAfterSeconds: liveness.staleAfterSeconds,
    });
  }

  return workers;
}

export function filterWorkers(
  workers: readonly WorkerView[],
  query: {
    readonly cli?: string;
    readonly state: WorkerStateFilter;
  },
): readonly WorkerView[] {
  return workers
    .filter((worker) => {
      if (query.cli && worker.cli !== query.cli) {
        return false;
      }

      switch (query.state) {
        case "registered":
          return worker.registered;
        case "live":
          return worker.live;
        default:
          return true;
      }
    })
    .sort((left, right) => left.agentId.localeCompare(right.agentId));
}

export function filterEligibleWorkers(
  workers: readonly WorkerView[],
  query: {
    readonly assignedTo?: string;
    readonly blockedAgentIds?: readonly string[];
    readonly phase?: string;
  },
): readonly WorkerView[] {
  const blockedAgentIds = new Set(
    (query.blockedAgentIds ?? [])
      .map((value) => value.trim())
      .filter((value) => value.length > 0),
  );

  return workers
    .filter((worker) => worker.registered)
    .filter((worker) => {
      if (query.assignedTo && worker.agentId !== query.assignedTo) {
        return false;
      }
      if (blockedAgentIds.has(worker.agentId)) {
        return false;
      }
      if (!query.phase || worker.phases.length === 0) {
        return true;
      }
      return worker.phases.includes(query.phase);
    })
    .sort((left, right) => left.agentId.localeCompare(right.agentId));
}

export function buildListWorkersResult(input: {
  readonly presenceContract: string;
  readonly presenceError?: string;
  readonly presencePath: string;
  readonly presenceSource?: string;
  readonly presenceStatus: "invalid" | "loaded" | "missing";
  readonly registryWorkerCount: number;
  readonly registryError?: string;
  readonly registryPath: string;
  readonly registrySource?: string;
  readonly registryStatus: "invalid" | "loaded" | "missing";
  readonly stateFilter: WorkerStateFilter;
  readonly workers: readonly WorkerView[];
}): ListWorkersResult {
  return {
    count: input.workers.length,
    presenceSource: {
      contract: input.presenceContract,
      error: input.presenceError,
      liveCount: input.workers.filter((worker) => worker.live).length,
      path: input.presencePath,
      // ADR 0028: which of table state, file, or missing answered. Part of the
      // response rather than internal, because a caller that cannot see this
      // cannot tell a table-resolved fleet from a file-resolved one, and cannot
      // tell an idle fleet from an unreadable source.
      ...(input.presenceSource ? { source: input.presenceSource } : {}),
      status: input.presenceStatus,
    },
    registrySource: {
      error: input.registryError,
      path: input.registryPath,
      ...(input.registrySource ? { source: input.registrySource } : {}),
      status: input.registryStatus,
      workerCount: input.registryWorkerCount,
    },
    stateFilter: input.stateFilter,
    workers: input.workers,
  };
}
