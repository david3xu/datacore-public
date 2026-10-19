#!/usr/bin/env bun
import { accessSync, constants, existsSync, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";

import { parseShellEnvFile } from "@datacore/workspace-tooling/env-file";

import {
  AZURE_WORKER_REGISTRY_RELATIVE,
  CLIENT_TOKENS_ENV_RELATIVE,
  buildBundlePath,
} from "./local-bundle-paths";
import { lookupAzureWorkerToken } from "./local-edition-utils";
import { buildRegistryPath } from "./local-runtime-state";

export { parseShellEnvFile };
export { captureCommand, requireCommand, runCommand } from "./local-process";

export const LOCAL_EDITION_SYSTEM_PATH = "/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/local/sbin:/usr/bin:/bin:/usr/sbin:/sbin";

export function requireBundleEnv(bundleDir: string): Record<string, string> {
  const envPath = `${bundleDir}/.env`;
  if (!existsSync(envPath)) {
    throw new Error(`Missing ${envPath}. Run ./install-datacore-local.sh first.`);
  }
  return parseShellEnvFile(envPath);
}

export function requireClientTokens(bundleDir: string): Record<string, string> {
  const tokenPath = buildBundlePath(bundleDir, CLIENT_TOKENS_ENV_RELATIVE);
  if (!existsSync(tokenPath)) {
    throw new Error("Missing generated/client-tokens.env. Run ./install-datacore-local.sh first.");
  }
  return parseShellEnvFile(tokenPath);
}

export function loadLocalEditionEnv(
  bundleDir: string,
  env: NodeJS.ProcessEnv,
  options: { readonly clientTokens?: boolean } = {},
): void {
  Object.assign(env, requireBundleEnv(bundleDir));
  if (options.clientTokens) Object.assign(env, requireClientTokens(bundleDir));
}

export function augmentLocalEditionPath(env: NodeJS.ProcessEnv): void {
  env.PATH = `${LOCAL_EDITION_SYSTEM_PATH}:${env.PATH ?? ""}`;
}

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveLocalEditionCommand(command: string, env: NodeJS.ProcessEnv): string | undefined {
  augmentLocalEditionPath(env);
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    const resolved = join(dir, command);
    if (isExecutable(resolved)) return resolved;
  }
  return undefined;
}

export function workerRegistryPath(bundleDir: string, env: NodeJS.ProcessEnv): string {
  const runtimeRegistryPath = env.DATACORE_HOME ? buildRegistryPath(env.DATACORE_HOME) : "";
  if (runtimeRegistryPath && existsSync(runtimeRegistryPath)) return runtimeRegistryPath;
  return buildBundlePath(bundleDir, AZURE_WORKER_REGISTRY_RELATIVE);
}

export function requireAzureWorkerToken(bundleDir: string, agentId: string, env: NodeJS.ProcessEnv): string {
  const registryPath = workerRegistryPath(bundleDir, env);
  if (!existsSync(registryPath)) {
    throw new Error("Missing generated/azure-worker-registry.json. Run ./install-datacore-local.sh first.");
  }
  return lookupAzureWorkerToken(registryPath, agentId);
}
