import path from "node:path";

import { readShellEnvFileOrEmpty } from "@datacore/workspace-tooling/env-file";

export const DEFAULT_VAULT_DIR = "docs/phd-research";

const LOCAL_ENV_FILENAME = ".phd-notion-sync.env";
const LOCAL_ENV_KEYS = ["NOTION_TOKEN", "NOTION_DATABASE_ID"] as const;

/**
 * Merge the optional operator-local Notion settings without overriding values
 * already supplied by the process environment. The local file is ignored by
 * Git and is owned by this command's operator workflow.
 */
export function loadNotionSyncEnv(baseEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const rootDir = path.resolve(baseEnv.DATACORE_PLATFORM_ROOT ?? process.cwd());
  const envPath = path.join(rootDir, DEFAULT_VAULT_DIR, LOCAL_ENV_FILENAME);
  const localValues = readShellEnvFileOrEmpty(envPath);
  const merged: NodeJS.ProcessEnv = { ...baseEnv };
  for (const key of LOCAL_ENV_KEYS) {
    if (!merged[key] && localValues[key] !== undefined) merged[key] = localValues[key];
  }
  return merged;
}
