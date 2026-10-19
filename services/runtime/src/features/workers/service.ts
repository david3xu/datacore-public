import {
  buildListWorkersResult,
  buildWorkersMap,
  filterEligibleWorkers,
  filterWorkers,
} from "./views.js";
import { livenessFromPresence } from "./liveness.js";
import { loadPresence, loadRegistry, resolvePresence, resolveRegistry } from "./sources.js";
import type {
  ListWorkersResult,
  PresenceWorker,
  RegistryWorker,
  WorkerSnapshot,
  WorkerSourceStatus,
  WorkerStateFilter,
  WorkerView,
} from "./types.js";
import type { StorageAdapter } from "../../adapters/storage/contract.js";

export type {
  ListWorkersResult,
  PresenceWorker,
  RegistryWorker,
  WorkerSnapshot,
  WorkerStateFilter,
  WorkerView,
} from "./types.js";

interface ListWorkersQuery {
  readonly cli?: string;
  readonly state: WorkerStateFilter;
}

interface EligibleWorkersQuery {
  readonly assignedTo?: string;
  readonly blockedAgentIds?: readonly string[];
  readonly phase?: string;
}

export class WorkersService {
  constructor(
    private readonly workerRegistryPath: string,
    private readonly workerPresencePath: string,
    /**
     * Optional so every existing construction site keeps working unchanged and
     * keeps resolving from files. When present, ADR 0028 table state takes
     * precedence over the files -- see resolveSnapshot.
     */
    private readonly eventStore?: StorageAdapter,
  ) {}

  /**
   * Snapshot with ADR 0028 reader precedence: Runtime table state first when a
   * row exists and is fresh, then the configured file, then missing.
   *
   * Async because table state lives behind the storage adapter, whereas
   * loadSnapshot below is synchronous and file-only. Both exist rather than one
   * replacing the other: callers that can await should, and the synchronous path
   * remains the behaviour a local install gets when nothing publishes.
   */
  async resolveSnapshot(): Promise<WorkerSnapshot> {
    const [registry, presence] = await Promise.all([
      resolveRegistry(this.workerRegistryPath, this.eventStore),
      resolvePresence(this.workerPresencePath, this.eventStore),
    ]);
    const workers = [
      ...buildWorkersMap(registry.items, presence.items, livenessFromPresence).values(),
    ];

    return { presence, registry, workers };
  }

  /**
   * One registry + presence read, reusable across a single request.
   *
   * Exists because listWorkers and listEligibleWorkers each used to load
   * independently, and buildWakeReadiness called listWorkers again on its
   * no-eligible-worker branch. A briefing therefore performed one presence read
   * per task plus one for the top-level array, and those reads were not
   * guaranteed to agree with each other: presence is rewritten on every worker
   * heartbeat, so a response could report a worker heartbeat_live at the top level
   * and not_live inside a task's eligible_workers. That intra-response
   * contradiction is the shape of the Round 5 sighting.
   *
   * Callers that produce one response should take a snapshot once and pass it to
   * every read in that response.
   */
  loadSnapshot(): WorkerSnapshot {
    const registry = loadRegistry(this.workerRegistryPath);
    const presence = loadPresence(this.workerPresencePath);
    const workers = [
      ...buildWorkersMap(registry.items, presence.items, livenessFromPresence).values(),
    ];

    return { presence, registry, workers };
  }

  listWorkers(query: ListWorkersQuery, snapshot?: WorkerSnapshot): ListWorkersResult {
    const { presence, registry, workers } = snapshot ?? this.loadSnapshot();
    const filtered = filterWorkers(workers, query);

    return buildListWorkersResult({
      presenceContract: presence.contract,
      presenceError: presence.error,
      presencePath: presence.path,
      presenceSource: presence.source,
      presenceStatus: presence.status,
      registryError: registry.error,
      registryPath: registry.path,
      registrySource: registry.source,
      registryStatus: registry.status,
      registryWorkerCount: registry.items.length,
      stateFilter: query.state,
      workers: filtered,
    });
  }

  /**
   * Returns the eligible workers together with the provenance of the presence
   * read that produced their liveness.
   *
   * The presence fields are returned rather than dropped because liveness here
   * is only as trustworthy as the presence load: on a missing or unparseable
   * presence file every worker is reported not_live, which is indistinguishable
   * from a genuinely idle fleet unless the caller can see the read status.
   */
  listEligibleWorkers(query: EligibleWorkersQuery, snapshot?: WorkerSnapshot): {
    readonly presence: { readonly error?: string; readonly status: WorkerSourceStatus };
    readonly workers: readonly WorkerView[];
  } {
    const { presence, workers } = snapshot ?? this.loadSnapshot();
    return {
      presence: { ...(presence.error ? { error: presence.error } : {}), status: presence.status },
      workers: filterEligibleWorkers(workers, query),
    };
  }
}
