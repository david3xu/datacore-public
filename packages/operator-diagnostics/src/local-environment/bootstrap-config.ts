import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";

import { parseShellEnvFile } from "@datacore/workspace-tooling/env-file";
import {
  readyUrlForBaseUrl,
  resolveRuntimeBaseUrlFromEnv,
  stripTrailingSlashes,
} from "../http/urls.ts";
import { requireServiceBaseUrlFromEnv } from "../service-endpoints.ts";

interface BootstrapUrls {
  readonly runtimeBaseUrl: string;
  readonly runtimeReadyUrl: string;
  readonly coordinatorBaseUrl: string;
  readonly coordinatorReadyUrl: string;
  readonly gatewayBaseUrl: string;
  readonly gatewayReadyUrl: string;
}

export function resolveBootstrapUrls(env: NodeJS.ProcessEnv): BootstrapUrls {
  const runtime = resolveRuntimeBaseUrlFromEnv(env);
  const coordinator = stripTrailingSlashes(requireServiceBaseUrlFromEnv(
    env,
    ["DATACORE_COORDINATOR_URL"],
    "COORDINATOR_HTTP_PORT",
    "DATACORE_COORDINATOR_URL or COORDINATOR_HTTP_PORT must be set explicitly.",
  ));
  const gateway = stripTrailingSlashes(requireServiceBaseUrlFromEnv(
    env,
    ["DATACORE_GATEWAY_URL"],
    "GATEWAY_HTTP_PORT",
    "DATACORE_GATEWAY_URL or GATEWAY_HTTP_PORT must be set explicitly.",
  ));
  return {
    runtimeBaseUrl: runtime,
    runtimeReadyUrl: readyUrlForBaseUrl(runtime),
    coordinatorBaseUrl: coordinator,
    coordinatorReadyUrl: readyUrlForBaseUrl(coordinator),
    gatewayBaseUrl: gateway,
    gatewayReadyUrl: readyUrlForBaseUrl(gateway),
  };
}

export function resolveRuntimeSourceDir(rootDir: string, value: string | undefined): string {
  const sourceDir = value || "services/runtime";
  if (!isAbsolute(sourceDir) && existsSync(join(rootDir, sourceDir))) {
    return join(rootDir, sourceDir);
  }
  return sourceDir;
}

/**
 * Merge the root .env over the operator's environment.
 *
 * Non-empty file values still win. Blank placeholders (`KEY=`) do not erase
 * values supplied by the operator because bootstrap creates some identity
 * keys as empty placeholders in the root .env.
 */
export function mergeEnvFileOverOperatorEnv(
  fileValues: Readonly<Record<string, string>>,
  baseEnv: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = { ...baseEnv };
  for (const [key, value] of Object.entries(fileValues)) {
    if (value.trim() === "" && (baseEnv[key] ?? "").trim() !== "") continue;
    merged[key] = value;
  }
  return merged;
}

export function loadBootstrapEnvFile(envPath: string, baseEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return mergeEnvFileOverOperatorEnv(parseShellEnvFile(envPath), baseEnv);
}
