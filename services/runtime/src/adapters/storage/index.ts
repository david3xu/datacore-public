import type { Pool } from "pg";

import type { StorageBackend } from "../../platform/contracts/backends.js";
import type { StorageAdapter } from "./contract.js";
import { PostgresEventStore } from "./postgres/index.js";

export type {
  CreateAgentRecordInput,
  EventListFilters,
  FactListFilters,
  ProjectedFact,
  StoredAgentCredential,
  StoredAgentRecord,
  StorageAdapter,
  TaskHistoryFilters,
  TaskHistoryScanResult,
} from "./contract.js";

export function createStorageAdapter(
  backend: StorageBackend,
  pool: Pool,
): StorageAdapter {
  switch (backend) {
    case "postgres":
      return new PostgresEventStore(pool);
  }
}
