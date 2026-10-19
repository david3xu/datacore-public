export const DEFAULT_STORAGE_BACKEND = "postgres" as const;
export const DEFAULT_SEARCH_BACKEND = "postgres" as const;

export const STORAGE_BACKENDS = [DEFAULT_STORAGE_BACKEND] as const;
export const SEARCH_BACKENDS = [DEFAULT_SEARCH_BACKEND] as const;

export type StorageBackend = (typeof STORAGE_BACKENDS)[number];
export type SearchBackend = (typeof SEARCH_BACKENDS)[number];
