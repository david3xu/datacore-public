// Reconcile Runtime table state with file fallbacks for worker sources.
import {
  WORKER_FLEET_STATE_KIND_EXPIRES,
  WORKER_FLEET_STATE_KIND_PRESENCE,
  WORKER_FLEET_STATE_KIND_REGISTRY,
  WORKER_FLEET_STATE_PRESENCE_DEFAULT_WINDOW_SECONDS,
  WORKER_FLEET_STATE_PRESENCE_MAX_WINDOW_SECONDS,
  WORKER_FLEET_STATE_SOURCE_FILE,
  WORKER_FLEET_STATE_SOURCE_MISSING,
  WORKER_FLEET_STATE_SOURCE_TABLE,
  type WorkerFleetStateSource,
} from "@datacore/runtime-contracts/worker-fleet-state";
import { readOptionalString } from "@datacore/lifecycle-vocabulary";
import { isPlainJsonObject as isPlainObject } from "@datacore/runtime-contracts/json";

import type {
  StorageAdapter,
  StoredWorkerFleetState,
  WorkerFleetStateKind,
} from "../../../adapters/storage/contract.js";
import { log } from "../../../platform/logging/index.js";
import type { PresenceWorker, RegistryWorker, WorkerSourceStatus } from "../types.js";
import {
  DEFAULT_PRESENCE_CONTRACT,
  loadPresence,
  loadRegistry,
  normalizePresenceWorker,
  normalizeRegistryWorker,
  readOptionalPositiveInteger,
  readWorkersArray,
} from "./file.js";

const MILLISECONDS_PER_SECOND = 1000;

/**
 * Reader precedence for ADR 0028, applied per kind:
 *
 *   1. Runtime table state, when a row exists and is inside its freshness window
 *   2. the configured filesystem path, when it exists
 *   3. missing, which stays a valid state rather than an error
 *
 * Presence has a freshness window and registry does not, which is the whole
 * asymmetry the ADR turns on: a presence row older than the staleness window is
 * not evidence of liveness and must fall through to the file rather than answer
 * with it, while a registry row that is a week old is still the roster.
 *
 * Falling through on a stale row rather than returning it is deliberate. A
 * hosted Runtime whose publisher has died should look the same as one that was
 * never published to, so the operator sees "no live workers" from the source
 * they can act on instead of a frozen snapshot that reads as authoritative.
 */
/**
 * The window a presence row itself declares, taken from the `stale_after_seconds`
 * its workers already carry.
 *
 * The publisher owns this value -- it writes it per worker from
 * DATACORE_WORKER_PRESENCE_STALE_AFTER_SECONDS, and livenessFromPresence has
 * always honoured it per worker. Deriving the row window from the same field is
 * what keeps one value governing both sides. A second constant here would drift
 * the moment an operator tuned that env var, and the symptom would be "no live
 * workers" -- the exact failure this ADR removes.
 *
 * The maximum across the row is the right reduction, not the minimum: the row is
 * worth reading while any worker in it could still be live, and per-worker
 * liveness then does the fine-grained work it already does. Taking the minimum
 * would discard a row that still contains live workers on longer windows.
 *
 * A declared value that is not a positive integer, or is beyond the sane
 * ceiling, is logged and ignored rather than honoured. Presence that effectively
 * never expires is indistinguishable from the frozen snapshot this ADR removed,
 * so configuration must not be able to reintroduce it silently.
 */
function declaredPresenceWindowSeconds(payload: unknown): number {
  if (!isPlainObject(payload) || !Array.isArray(payload.workers)) {
    return WORKER_FLEET_STATE_PRESENCE_DEFAULT_WINDOW_SECONDS;
  }

  let declared = 0;
  const rejected: unknown[] = [];
  for (const worker of payload.workers) {
    if (!isPlainObject(worker) || worker.stale_after_seconds === undefined) {
      continue;
    }

    const parsed = readOptionalPositiveInteger(worker.stale_after_seconds);
    if (parsed === undefined || parsed > WORKER_FLEET_STATE_PRESENCE_MAX_WINDOW_SECONDS) {
      rejected.push(worker.stale_after_seconds);
      continue;
    }

    declared = Math.max(declared, parsed);
  }

  if (rejected.length > 0) {
    log.warn("worker_presence_declared_window_rejected", {
      ceiling_seconds: WORKER_FLEET_STATE_PRESENCE_MAX_WINDOW_SECONDS,
      fallback_seconds: WORKER_FLEET_STATE_PRESENCE_DEFAULT_WINDOW_SECONDS,
      rejected_values: rejected.slice(0, 5).map((value) => String(value)),
    });
  }

  return declared > 0 ? declared : WORKER_FLEET_STATE_PRESENCE_DEFAULT_WINDOW_SECONDS;
}

function tableRowIsFresh(stored: StoredWorkerFleetState, nowMs: number): boolean {
  if (!WORKER_FLEET_STATE_KIND_EXPIRES[stored.kind]) {
    return true;
  }

  const storedMs = Date.parse(stored.storedAt);
  if (Number.isNaN(storedMs)) {
    return false;
  }

  const windowSeconds = declaredPresenceWindowSeconds(stored.payload);
  return (nowMs - storedMs) / MILLISECONDS_PER_SECOND <= windowSeconds;
}

async function readFreshTableState(
  storage: StorageAdapter | undefined,
  kind: WorkerFleetStateKind,
  nowMs: number,
): Promise<Record<string, unknown> | undefined> {
  if (!storage) {
    return undefined;
  }

  let rows: readonly StoredWorkerFleetState[];
  try {
    if (storage.listWorkerFleetStates) {
      rows = await storage.listWorkerFleetStates(kind);
    } else {
      const stored = await storage.getWorkerFleetState(kind);
      rows = stored ? [stored] : [];
    }
  } catch {
    // A storage failure must not take the gates down: fall through to the file,
    // which is exactly the behaviour that existed before this table did.
    return undefined;
  }

  const fresh = rows.filter(
    (row) => tableRowIsFresh(row, nowMs) && isPlainObject(row.payload),
  );
  const [first] = fresh;
  if (first === undefined) {
    return undefined;
  }
  if (fresh.length === 1) {
    return first.payload as Record<string, unknown>;
  }
  return mergeFleetStatePayloads(first, fresh);
}

/**
 * One row per publishing bridge. Taking only the newest row made the fleet
 * whichever bridge heartbeated last: with an implementation bridge and a
 * review bridge both publishing every ten seconds, each one's worker kept
 * disappearing from the other's snapshot and dispatch reported it "not
 * registered". Merge every fresh row instead. Rows arrive newest first, so
 * the first entry seen for an agent_id wins and the envelope fields come from
 * the newest row.
 */
function mergeFleetStatePayloads(
  newestRow: StoredWorkerFleetState,
  rows: readonly StoredWorkerFleetState[],
): Record<string, unknown> {
  const newest = newestRow.payload as Record<string, unknown>;
  const seen = new Set<string>();
  const workers: unknown[] = [];
  for (const row of rows) {
    const entries = (row.payload as Record<string, unknown>).workers;
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      const agentId = isPlainObject(entry) ? readOptionalString(entry.agent_id) : undefined;
      if (agentId !== undefined) {
        if (seen.has(agentId)) continue;
        seen.add(agentId);
      }
      workers.push(entry);
    }
  }
  return { ...newest, workers };
}

/**
 * Which of the three sources answered. A file read that found nothing reports
 * `missing` rather than `file`: "the file said there are no workers" and
 * "there was no file" are different facts, and only the second one is an
 * operator action. Collapsing them is what makes a missing presence file look
 * like an idle fleet.
 */
function fileSourceFor(status: WorkerSourceStatus): WorkerFleetStateSource {
  return status === "missing"
    ? WORKER_FLEET_STATE_SOURCE_MISSING
    : WORKER_FLEET_STATE_SOURCE_FILE;
}

export async function resolveRegistry(
  path: string,
  storage?: StorageAdapter,
  nowMs: number = Date.now(),
): Promise<{
  readonly error?: string;
  readonly items: readonly RegistryWorker[];
  readonly path: string;
  readonly source: WorkerFleetStateSource;
  readonly status: WorkerSourceStatus;
}> {
  const payload = await readFreshTableState(storage, WORKER_FLEET_STATE_KIND_REGISTRY, nowMs);
  if (payload) {
    return {
      items: readWorkersArray(payload.workers, normalizeRegistryWorker),
      path,
      source: WORKER_FLEET_STATE_SOURCE_TABLE,
      status: "loaded",
    };
  }

  const file = loadRegistry(path);
  return { ...file, source: fileSourceFor(file.status) };
}

export async function resolvePresence(
  path: string,
  storage?: StorageAdapter,
  nowMs: number = Date.now(),
): Promise<{
  readonly contract: string;
  readonly error?: string;
  readonly items: readonly PresenceWorker[];
  readonly path: string;
  readonly source: WorkerFleetStateSource;
  readonly status: WorkerSourceStatus;
}> {
  const payload = await readFreshTableState(storage, WORKER_FLEET_STATE_KIND_PRESENCE, nowMs);
  if (payload) {
    return {
      contract: readOptionalString(payload.contract) ?? DEFAULT_PRESENCE_CONTRACT,
      items: readWorkersArray(payload.workers, normalizePresenceWorker),
      path,
      source: WORKER_FLEET_STATE_SOURCE_TABLE,
      status: "loaded",
    };
  }

  const file = loadPresence(path);
  return { ...file, source: fileSourceFor(file.status) };
}
