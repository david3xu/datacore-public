import { Pool } from "pg";

import type { AdapterRuntime, AdapterRuntimeConfig } from "./contract.js";
import { createSearchAdapter } from "./search/index.js";
import { createStorageAdapter } from "./storage/index.js";

export function createAdapterRuntime(
  config: AdapterRuntimeConfig,
): AdapterRuntime {
  const pool = new Pool({
    connectionString: config.databaseUrl,
  });

  const storage = createStorageAdapter(config.storageBackend, pool);
  const search = createSearchAdapter(config.searchBackend, pool);

  return {
    search,
    storage,
    init: async (): Promise<void> => {
      await storage.init();
    },
    shutdown: async (): Promise<void> => {
      await pool.end();
    },
  };
}
