import { PROJECTION_CONTRACT_V1 } from "@datacore/runtime-contracts/executor-capability-projection";
import { readOptionalString as readOptionalQueryString } from "@datacore/lifecycle-vocabulary";
import type {
  StorageAdapter,
  StoredExecutorCapabilityProjection,
} from "../../adapters/storage/contract.js";
import { PermanentError } from "../../platform/errors/index.js";
import { jsonResponse } from "../../platform/http/index.js";
import { isPlainJsonObject as isPlainObject } from "@datacore/runtime-contracts/json";
import { readRequestJson } from "../shared/request-json.js";
import {
  isParseableTimestamp,
  storedAgeSeconds,
} from "../shared/time.js";

/**
 * HTTP surface for the Runtime-owned executor capability projection.
 *
 * ADR 0026 moves this projection off a shared host file and onto Runtime table
 * state. Coordinator publishes here; dispatch preflight and host-side operator
 * tooling read from here. One row per publishing Coordinator identity, keyed on
 * `coordinator_agent_id` alone. Project is a field inside the payload, not a
 * dimension of the row.
 *
 * Deep validation of the projection body is deliberately left to the shape
 * validator the reader already uses, so this handler and the published JSON
 * schema both gate the envelope only and cannot drift away from it.
 */

const STATUS_UNPROCESSABLE = 422;
const STATUS_NOT_FOUND = 404;
function readCapabilityCount(projection: Record<string, unknown>): number {
  const capabilities = projection.capabilities;
  return Array.isArray(capabilities) ? capabilities.length : 0;
}

function requireProjectionEnvelope(body: unknown): Record<string, unknown> {
  if (!isPlainObject(body)) {
    throw new PermanentError(
      "Request body must be a JSON object.",
      STATUS_UNPROCESSABLE,
      { field: "body" },
    );
  }

  const projection = body.projection;
  if (!isPlainObject(projection)) {
    throw new PermanentError(
      "Field 'projection' must be an executor capability projection object.",
      STATUS_UNPROCESSABLE,
      { field: "projection" },
    );
  }

  const envelope = projection;
  if (envelope.contract !== PROJECTION_CONTRACT_V1) {
    throw new PermanentError(
      "Field 'projection.contract' does not match the contract this Runtime accepts.",
      STATUS_UNPROCESSABLE,
      { expected: PROJECTION_CONTRACT_V1, field: "projection.contract" },
    );
  }

  const generatedAt = envelope.generated_at;
  if (!isParseableTimestamp(generatedAt)) {
    throw new PermanentError(
      "Field 'projection.generated_at' must be an ISO 8601 timestamp.",
      STATUS_UNPROCESSABLE,
      { field: "projection.generated_at" },
    );
  }

  return envelope;
}

export async function handlePublishExecutorCapabilityProjection(
  request: Request,
  eventStore: StorageAdapter,
  coordinatorAgentId: string,
): Promise<Response> {
  const body = await readRequestJson(request);
  const envelope = requireProjectionEnvelope(body);
  const stored = await eventStore.publishExecutorCapabilityProjection({
    capabilityCount: readCapabilityCount(envelope),
    contract: PROJECTION_CONTRACT_V1,
    coordinatorAgentId,
    generatedAt: envelope.generated_at as string,
    projection: envelope,
  });

  return jsonResponse({
    capability_count: stored.capabilityCount,
    coordinator_agent_id: stored.coordinatorAgentId,
    projection_version: stored.projectionVersion,
    stored_at: stored.storedAt,
  });
}

export async function handleReadExecutorCapabilityProjection(
  request: Request,
  eventStore: StorageAdapter,
): Promise<Response> {
  const url = new URL(request.url);
  const requested = readOptionalQueryString(
    url.searchParams.get("coordinator_agent_id"),
  );
  const stored: StoredExecutorCapabilityProjection | null =
    await eventStore.getExecutorCapabilityProjection(
      requested,
    );

  if (!stored) {
    throw new PermanentError(
      "No executor capability projection has been published.",
      STATUS_NOT_FOUND,
      { field: "coordinator_agent_id" },
    );
  }

  return jsonResponse({
    age_seconds: storedAgeSeconds(stored.storedAt, Date.now()),
    coordinator_agent_id: stored.coordinatorAgentId,
    projection: stored.projection,
    projection_version: stored.projectionVersion,
    stored_at: stored.storedAt,
  });
}
