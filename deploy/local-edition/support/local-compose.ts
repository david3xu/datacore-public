import { join } from "node:path";

export const DEFAULT_LOCAL_COMPOSE_PROJECT = "datacore-local";
export const DEFAULT_LOCAL_HOME_DIRNAME = ".datacore-local";
export const DEFAULT_LOCAL_COMPOSE_CACHE_ROOT_RELATIVE = "compose-workspaces";

export const DEFAULT_RUNTIME_CONTAINER_NAME =
  `${DEFAULT_LOCAL_COMPOSE_PROJECT}-runtime-1`;
export const DEFAULT_COORDINATOR_CONTAINER_NAME =
  `${DEFAULT_LOCAL_COMPOSE_PROJECT}-coordinator-1`;

export function buildDefaultLocalHome(homeDir: string): string {
  return join(homeDir, DEFAULT_LOCAL_HOME_DIRNAME);
}

export function buildDefaultComposeCacheRoot(homeDir: string): string {
  return join(buildDefaultLocalHome(homeDir), DEFAULT_LOCAL_COMPOSE_CACHE_ROOT_RELATIVE);
}
