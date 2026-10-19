import type { Pool } from "pg";

import type { SearchBackend } from "../../platform/contracts/backends.js";
import type { SearchAdapter } from "./contract.js";
import { PostgresSearchAdapter } from "./postgres/index.js";

export type { SearchAdapter, SearchQueryFilters, SearchResult } from "./contract.js";

export function createSearchAdapter(
  backend: SearchBackend,
  pool: Pool,
): SearchAdapter {
  switch (backend) {
    case "postgres":
      return new PostgresSearchAdapter(pool);
  }
}
