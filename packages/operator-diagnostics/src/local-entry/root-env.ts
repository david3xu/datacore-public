import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseShellEnvFile, readShellEnvFileOrEmpty } from "@datacore/workspace-tooling/env-file";

export function resolveRootEnvPath(rootDir: string): string {
  return join(rootDir, ".env");
}

function overlayEnvFile(values: Readonly<Record<string, string>>, baseEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...baseEnv, ...values };
}

export function loadRootEnvValues(rootDir: string, baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const envPath = resolveRootEnvPath(rootDir);
  return overlayEnvFile(readShellEnvFileOrEmpty(envPath), baseEnv);
}

export function loadEnvFileValues(path: string, baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (!existsSync(path)) throw new Error(`Missing ${path}`);
  return overlayEnvFile(parseShellEnvFile(path), baseEnv);
}
