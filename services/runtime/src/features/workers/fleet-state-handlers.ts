import {
  isWorkerFleetStateKind,
  WORKER_FLEET_STATE_CONTRACT_V1,
  WORKER_FLEET_STATE_KINDS_ALL,
} from "@datacore/runtime-contracts/worker-fleet-state";

import type {
  StorageAdapter,
  StoredWorkerFleetState,
  WorkerFleetStateKind,
} from "../../adapters/storage/contract.js";
import { PermanentError } from "../../platform/errors/index.js";
import { jsonResponse } from "../../platform/http/index.js";
import { readOptionalString as readOptionalQueryString } from "@datacore/lifecycle-vocabulary";
import { isPlainJsonObject as isPlainObject } from "@datacore/runtime-contracts/json";
import { readRequestJson } from "../shared/request-json.js";
import {
  isParseableTimestamp,
  storedAgeSeconds,
} from "../shared/time.js";

/**
 * HTTP surface for Runtime-owned worker fleet state (ADR 0028, coupling C5).
 *
 * The host bridge publishes here; the readiness gates read from here. One row
 * per (kind, publishing identity), upserted rather than appended: at a ten
 * second heartbeat this is the highest write-rate surface in the platform and
 * none of the history has value, since only the newest row is ever read and it
 * is read against a window that discards anything older than 120 seconds.
 *
 * Deep validation of the payload is deliberately left to the shape normalizer
 * the readers already use, so this handler gates the envelope only and cannot
 * drift away from it. Same division ADR 0026's projection handler makes.
 */

const STATUS_UNPROCESSABLE = 422;
const STATUS_NOT_FOUND = 404;
const STATUS_NOT_IMPLEMENTED = 501;
function readEntryCount(payload: Record<string, unknown>): number {
  const workers = payload.workers;
  if (Array.isArray(workers)) {
    return workers.length;
  }
  const entries = payload.entries;
  if (Array.isArray(entries)) {
    return entries.length;
  }
  return 0;
}

function requireStateEnvelope(body: unknown): Record<string, unknown> {
  if (!isPlainObject(body)) {
    throw new PermanentError(
      "Request body must be a JSON object.",
      STATUS_UNPROCESSABLE,
      { field: "body" },
    );
  }

  const state = body.state;
  if (!isPlainObject(state)) {
    throw new PermanentError(
      "Field 'state' must be a worker fleet state object.",
      STATUS_UNPROCESSABLE,
      { field: "state" },
    );
  }

  const envelope = state;
  if (envelope.contract !== WORKER_FLEET_STATE_CONTRACT_V1) {
    throw new PermanentError(
      "Field 'state.contract' does not match the contract this Runtime accepts.",
      STATUS_UNPROCESSABLE,
      { expected: WORKER_FLEET_STATE_CONTRACT_V1, field: "state.contract" },
    );
  }

  if (!isWorkerFleetStateKind(envelope.kind)) {
    throw new PermanentError(
      "Field 'state.kind' must name a supported worker fleet state kind.",
      STATUS_UNPROCESSABLE,
      { field: "state.kind", supported: [...WORKER_FLEET_STATE_KINDS_ALL] },
    );
  }

  const generatedAt = envelope.generated_at;
  if (!isParseableTimestamp(generatedAt)) {
    throw new PermanentError(
      "Field 'state.generated_at' must be an ISO 8601 timestamp.",
      STATUS_UNPROCESSABLE,
      { field: "state.generated_at" },
    );
  }

  return envelope;
}

export async function handlePublishWorkerFleetState(
  request: Request,
  eventStore: StorageAdapter,
  publisherAgentId: string,
): Promise<Response> {
  const body = await readRequestJson(request);
  const envelope = requireStateEnvelope(body);
  const stored = await eventStore.publishWorkerFleetState({
    contract: WORKER_FLEET_STATE_CONTRACT_V1,
    entryCount: readEntryCount(envelope),
    generatedAt: envelope.generated_at as string,
    kind: envelope.kind as WorkerFleetStateKind,
    payload: envelope,
    publisherAgentId,
  });

  return jsonResponse({
    entry_count: stored.entryCount,
    kind: stored.kind,
    publisher_agent_id: stored.publisherAgentId,
    state_version: stored.stateVersion,
    stored_at: stored.storedAt,
  });
}

export async function handleReadWorkerFleetState(
  request: Request,
  eventStore: StorageAdapter,
): Promise<Response> {
  const url = new URL(request.url);
  const requestedKind = readOptionalQueryString(url.searchParams.get("kind"));
  if (!isWorkerFleetStateKind(requestedKind)) {
    throw new PermanentError(
      "Query parameter 'kind' must name a supported worker fleet state kind.",
      STATUS_UNPROCESSABLE,
      { field: "kind", supported: [...WORKER_FLEET_STATE_KINDS_ALL] },
    );
  }

  const requestedPublisher = readOptionalQueryString(
    url.searchParams.get("publisher_agent_id"),
  );
  const stored: StoredWorkerFleetState | null = await eventStore.getWorkerFleetState(
    requestedKind,
    requestedPublisher,
  );

  if (!stored) {
    throw new PermanentError(
      "No worker fleet state has been published for this kind.",
      STATUS_NOT_FOUND,
      { field: "kind", kind: requestedKind },
    );
  }

  return jsonResponse({
    age_seconds: storedAgeSeconds(stored.storedAt, Date.now()),
    entry_count: stored.entryCount,
    kind: stored.kind,
    publisher_agent_id: stored.publisherAgentId,
    state: stored.payload,
    state_version: stored.stateVersion,
    stored_at: stored.storedAt,
  });
}

/**
 * Retire one publisher's row (operator only; the route requires the admin
 * scope). Registry rows never age out -- presence has a freshness window, the
 * roster does not -- and a row can otherwise be overwritten only by the
 * identity that published it, so a retired host bridge stayed on the roster
 * indefinitely (dcp2 kept listing codex-worker@gpt-5.6-terra, 2026-09-24).
 *
 * Both query parameters are required: retiring "the newest row" or "every
 * row" by omission would be too easy to do by accident on a shared Runtime.
 * The response names exactly what was removed.
 */
export async function handleRetireWorkerFleetState(
  request: Request,
  eventStore: StorageAdapter,
): Promise<Response> {
  const url = new URL(request.url);
  const requestedKind = readOptionalQueryString(url.searchParams.get("kind"));
  if (!isWorkerFleetStateKind(requestedKind)) {
    throw new PermanentError(
      "Query parameter 'kind' must name a supported worker fleet state kind.",
      STATUS_UNPROCESSABLE,
      { field: "kind", supported: [...WORKER_FLEET_STATE_KINDS_ALL] },
    );
  }
  const publisher = readOptionalQueryString(
    url.searchParams.get("publisher_agent_id"),
  );
  if (!publisher) {
    throw new PermanentError(
      "Query parameter 'publisher_agent_id' is required: name the publisher whose row to retire.",
      STATUS_UNPROCESSABLE,
      { field: "publisher_agent_id" },
    );
  }
  if (!eventStore.deleteWorkerFleetState) {
    throw new PermanentError(
      "This Runtime's storage adapter cannot retire worker fleet state.",
      STATUS_NOT_IMPLEMENTED,
      { field: "kind", kind: requestedKind },
    );
  }

  const removed = await eventStore.deleteWorkerFleetState(requestedKind, publisher);
  if (!removed) {
    throw new PermanentError(
      "No worker fleet state is stored for this kind and publisher.",
      STATUS_NOT_FOUND,
      { field: "publisher_agent_id", kind: requestedKind, publisher_agent_id: publisher },
    );
  }

  return jsonResponse({
    entry_count: removed.entryCount,
    kind: removed.kind,
    publisher_agent_id: removed.publisherAgentId,
    retired: true,
    state_version: removed.stateVersion,
    stored_at: removed.storedAt,
  });
}
