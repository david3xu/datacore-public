import { join, resolve } from "node:path";
import { expandHomePath } from "@datacore/workspace-tooling/paths";

export const DEFAULT_WORKSPACE_ROOT = join(process.env.HOME ?? "", "Developer");
export const DEFAULT_PLATFORM_ROOT = join(DEFAULT_WORKSPACE_ROOT, "datacore-platform");

export function resolvePath(path: string): string {
  return resolve(expandHomePath(path));
}

export function resolvePlatformRoot(moduleDir: string): string {
  return resolve(process.env.DATACORE_PLATFORM_ROOT || resolve(moduleDir, "../../../.."));
}
