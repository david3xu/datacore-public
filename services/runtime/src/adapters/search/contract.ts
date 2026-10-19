import type { AdapterHealth } from "../contract.js";
import type { StoredEvent } from "../../platform/events/envelope.js";

export interface SearchQueryFilters {
  readonly compressionSource?: string;
  readonly eventTypes?: readonly string[];
  readonly limit: number;
  readonly memoryKind?: string;
  readonly originSessionId?: string;
  readonly phase?: string;
  readonly projects: readonly string[] | null;
  readonly source?: string;
  readonly taskId?: string;
  readonly type?: string;
  readonly workerSessionEventId?: string;
}

export interface SearchResult extends StoredEvent {
  readonly rank: number;
  readonly snippet: string;
}

export interface SearchAdapter {
  query(queryText: string, filters: SearchQueryFilters): Promise<SearchResult[]>;
  healthcheck(): Promise<AdapterHealth>;
}
