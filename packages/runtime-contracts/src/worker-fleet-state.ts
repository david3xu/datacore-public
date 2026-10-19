/**
 * Runtime-owned worker fleet state (ADR 0028, coupling C5).
 *
 * Worker registry, worker presence, and project-to-workspace mapping were read
 * from host filesystem paths. A hosted Runtime has no bootstrap step that
 * populates them, and the hosted deployment mounted both from Key Vault. That
 * works for the registry, which changes when the roster changes. It does not
 * work for presence, and the reason is semantic rather than configuration:
 * the bridge rewrites presence every 10 seconds and a worker counts as live only
 * inside a 120 second window, while a Key-Vault-backed secret mounted into a
 * container is fixed for the life of the revision. Hosted Runtime therefore read
 * a snapshot that went stale about two minutes after deploy and never recovered,
 * blocking every subsequent dispatch to a local worker as not live.
 *
 * This module carries the vocabulary shared by the publisher (the bridge), the
 * Runtime API, and the readers. It follows ADR 0026's executor-capability
 * projection exactly rather than inventing a second pattern.
 */

export const WORKER_FLEET_STATE_CONTRACT_V1 = "worker_fleet_state_v1";

/**
 * The three state kinds. Registry and workspace mapping change rarely and could
 * justify a different shape from presence, but they are read together with
 * presence, in the same request, by the same readiness check. One read path is
 * worth more than a theoretical per-kind fit.
 */
export const WORKER_FLEET_STATE_KIND_PRESENCE = "presence";
export const WORKER_FLEET_STATE_KIND_PROJECT_WORKSPACES = "project_workspaces";
export const WORKER_FLEET_STATE_KIND_REGISTRY = "registry";

export const WORKER_FLEET_STATE_KINDS_ALL = [
  WORKER_FLEET_STATE_KIND_PRESENCE,
  WORKER_FLEET_STATE_KIND_PROJECT_WORKSPACES,
  WORKER_FLEET_STATE_KIND_REGISTRY,
] as const;

export type WorkerFleetStateKind = typeof WORKER_FLEET_STATE_KINDS_ALL[number];

export function isWorkerFleetStateKind(value: unknown): value is WorkerFleetStateKind {
  return typeof value === "string"
    && (WORKER_FLEET_STATE_KINDS_ALL as readonly string[]).includes(value);
}

/**
 * Which source answered a read. Reported rather than kept internal, because
 * liveness is only as trustworthy as the load that produced it: a missing
 * presence source makes every worker look not live, which is indistinguishable
 * from a genuinely idle fleet unless the caller can see where the answer came
 * from. The file reader already returned provenance for that reason, and the
 * property has to survive the move to table state.
 */
export const WORKER_FLEET_STATE_SOURCE_TABLE = "runtime_table";
export const WORKER_FLEET_STATE_SOURCE_FILE = "file";
export const WORKER_FLEET_STATE_SOURCE_MISSING = "missing";

export const WORKER_FLEET_STATE_SOURCES_ALL = [
  WORKER_FLEET_STATE_SOURCE_TABLE,
  WORKER_FLEET_STATE_SOURCE_FILE,
  WORKER_FLEET_STATE_SOURCE_MISSING,
] as const;

export type WorkerFleetStateSource = typeof WORKER_FLEET_STATE_SOURCES_ALL[number];

/**
 * Fallback presence window, used only when a published row declares none.
 *
 * This is NOT the authority on how long a heartbeat stays good. The publisher is,
 * and it already says so in the payload: the bridge writes `stale_after_seconds`
 * per worker (DATACORE_WORKER_PRESENCE_STALE_AFTER_SECONDS, default 120) and the
 * liveness rules have always honoured that per-worker value. A reader that
 * enforced its own fixed window instead would silently discard rows the
 * publisher still considers fresh whenever an operator tuned that env var -- and
 * the symptom would be "no live workers", which is the exact failure ADR 0028
 * exists to remove. Reading the env var on the Runtime side cannot fix that
 * either: it is a host variable, and a hosted Runtime runs in a container that
 * never sees the host environment, so it would only work in the topology that
 * never had the bug.
 *
 * So the window travels with the data, and this constant is what a row that
 * declares nothing falls back to.
 */
export const WORKER_FLEET_STATE_PRESENCE_DEFAULT_WINDOW_SECONDS = 120;

/**
 * Ceiling on a publisher-declared window. A row claiming a window longer than
 * this is treated as not declaring one at all, and the reader says so rather
 * than honouring it: presence that never expires is indistinguishable from the
 * frozen snapshot this ADR removed, so an implausible value must not be able to
 * reintroduce that failure by configuration.
 */
export const WORKER_FLEET_STATE_PRESENCE_MAX_WINDOW_SECONDS = 3600;

/**
 * Kinds that carry a liveness meaning, and therefore expire.
 *
 * Registry and workspace mapping are near-static and mean nothing about
 * liveness, so they do not expire -- a registry row that is a week old is still
 * the roster. Presence does expire, on the window its own payload declares.
 */
export const WORKER_FLEET_STATE_KIND_EXPIRES: Readonly<
  Record<WorkerFleetStateKind, boolean>
> = {
  [WORKER_FLEET_STATE_KIND_PRESENCE]: true,
  [WORKER_FLEET_STATE_KIND_PROJECT_WORKSPACES]: false,
  [WORKER_FLEET_STATE_KIND_REGISTRY]: false,
};
