import type { SearchAdapter } from "../adapters/search/contract.js";
import type { StorageAdapter } from "../adapters/storage/contract.js";
import { STORAGE_SCHEMA_VERSION } from "../platform/contracts/bounds.js";
import {
  RUNTIME_VERSION,
  SERVICE_NAME,
} from "../platform/contracts/runtime-identity.js";

interface RuntimeStatusSnapshot {
  readonly event_count: number;
  readonly projected_fact_count: number;
  readonly schema_version: number;
  readonly search: "degraded" | "ok";
  readonly service: string;
  readonly status: "degraded" | "ok";
  readonly storage: "degraded" | "ok";
  readonly uptime_seconds: number;
  readonly version: string;
}

export async function getRuntimeStatusSnapshot(
  eventStore: StorageAdapter,
  searchAdapter: SearchAdapter,
  startedAtMs: number,
): Promise<RuntimeStatusSnapshot> {
  const [storage, search, eventCount, projectedFactCount] = await Promise.all([
    eventStore.healthcheck(),
    searchAdapter.healthcheck(),
    eventStore.eventCount(),
    eventStore.projectedFactCount(),
  ]);
  const healthy = storage.healthy && search.healthy;
  return {
    event_count: eventCount ?? 0,
    projected_fact_count: projectedFactCount ?? 0,
    schema_version: STORAGE_SCHEMA_VERSION,
    search: search.healthy ? "ok" : "degraded",
    service: SERVICE_NAME,
    status: healthy ? "ok" : "degraded",
    storage: storage.healthy ? "ok" : "degraded",
    uptime_seconds: Math.floor((Date.now() - startedAtMs) / 1000),
    version: RUNTIME_VERSION,
  };
}
