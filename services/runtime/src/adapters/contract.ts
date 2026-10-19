import type { SearchBackend, StorageBackend } from "../platform/contracts/backends.js";
import type { SearchAdapter } from "./search/contract.js";
import type { StorageAdapter } from "./storage/contract.js";

export interface AdapterHealth {
  readonly detail?: string;
  readonly healthy: boolean;
}

export interface AdapterRuntimeConfig {
  readonly databaseUrl: string;
  readonly searchBackend: SearchBackend;
  readonly storageBackend: StorageBackend;
}

export interface AdapterRuntime {
  readonly search: SearchAdapter;
  readonly storage: StorageAdapter;
  init(): Promise<void>;
  shutdown(): Promise<void>;
}
