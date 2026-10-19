// Define shared worker source, snapshot, and view contracts.
import type { WorkerLivenessState } from "@datacore/lifecycle-vocabulary";
import type { WorkerFleetStateSource } from "@datacore/runtime-contracts/worker-fleet-state";

export type WorkerStateFilter = "all" | "live" | "registered";
export type WorkerSourceStatus = "invalid" | "loaded" | "missing";

export interface RegistryWorker {
  readonly agentId: string;
  readonly cli?: string;
  readonly modelAlias?: string;
  readonly phases: readonly string[];
}

export interface PresenceWorker {
  readonly agentId: string;
  readonly cli?: string;
  readonly invalidHeartbeatAt?: string;
  readonly lastHeartbeatAt?: string;
  readonly launcher?: string;
  readonly liveSessionStartedAt?: string;
  readonly modelAlias?: string;
  readonly staleAfterSeconds?: number;
}

export interface WorkerView {
  readonly agentId: string;
  readonly cli?: string;
  readonly lastHeartbeatAt?: string;
  readonly launcher?: string;
  readonly live: boolean;
  readonly liveSessionStartedAt?: string;
  readonly livenessReason: string;
  readonly livenessState: WorkerLivenessState;
  readonly modelAlias?: string;
  readonly phases: readonly string[];
  readonly registered: boolean;
  readonly staleAfterSeconds?: number;
}

export interface ListWorkersResult {
  readonly count: number;
  readonly presenceSource: {
    readonly contract: string;
    readonly error?: string;
    readonly liveCount: number;
    readonly path: string;
    readonly source?: string;
    readonly status: WorkerSourceStatus;
  };
  readonly registrySource: {
    readonly error?: string;
    readonly path: string;
    readonly source?: string;
    readonly status: WorkerSourceStatus;
    readonly workerCount: number;
  };
  readonly stateFilter: WorkerStateFilter;
  readonly workers: readonly WorkerView[];
}

export interface WorkerSnapshot {
  readonly presence: {
    readonly contract: string;
    readonly error?: string;
    readonly items: readonly PresenceWorker[];
    readonly path: string;
    readonly source?: WorkerFleetStateSource;
    readonly status: WorkerSourceStatus;
  };
  readonly registry: {
    readonly error?: string;
    readonly items: readonly RegistryWorker[];
    readonly path: string;
    readonly source?: WorkerFleetStateSource;
    readonly status: WorkerSourceStatus;
  };
  readonly workers: readonly WorkerView[];
}
