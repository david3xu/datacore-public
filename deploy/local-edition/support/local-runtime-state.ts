import { join } from "node:path";

export const PRESENCE_CONTRACT = "launcher_session_heartbeat_v1";
export const PRESENCE_FILE_RELATIVE = "runtime/worker-presence.json";
export const REGISTRY_FILE_RELATIVE = "runtime/worker-registry.json";
export const PRESENCE_HEARTBEAT_INTERVAL_ENV =
  "DATACORE_WORKER_PRESENCE_HEARTBEAT_INTERVAL_SECONDS";
export const PRESENCE_STALE_AFTER_ENV =
  "DATACORE_WORKER_PRESENCE_STALE_AFTER_SECONDS";
export const DEFAULT_PRESENCE_HEARTBEAT_INTERVAL_SECONDS = 10;
export const DEFAULT_PRESENCE_STALE_AFTER_SECONDS = 120;

export function buildPresencePath(datacoreHome: string): string {
  return join(datacoreHome, PRESENCE_FILE_RELATIVE);
}

export function buildRegistryPath(datacoreHome: string): string {
  return join(datacoreHome, REGISTRY_FILE_RELATIVE);
}
