// Shared option-builder for `datacore doctor`. Used by both the
// `doctor-cli.ts` standalone entry point AND `install-datacore-local.ts`
// post-install gate. Centralising the option derivation guarantees
// the install's gate and the operator's later `./doctor.sh` invocation
// probe the same URLs, container names, and workspace dir, so a green
// install gate and a green operator-run doctor cannot disagree.
//
// Layered precedence for every derived value (top wins):
//   1. Explicit env-var override (DATACORE_DOCTOR_*)
//   2. Value read from the bundle's .env (port + project layout)
//   3. doctor.ts hardcoded default

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { DoctorOptions } from "./doctor";

/**
 * Parse a KEY=value env file into a string map. Returns an empty map
 * if the file is missing or unreadable. Intentionally permissive —
 * doctor and install are both read-mostly callers and should never
 * crash because the .env couldn't be parsed.
 */
function readEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) return {};
  try {
    const result: Record<string, string> = {};
    for (const line of readFileSync(path, "utf8").split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      const value = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
      if (key) result[key] = value;
    }
    return result;
  } catch {
    return {};
  }
}

/**
 * Build the DoctorOptions for one bundle by reading the bundle's
 * .env and (optionally) honoring DATACORE_DOCTOR_* env-var overrides.
 *
 * @param bundleDir the bundle directory (the dir holding .env, generated/, etc.)
 * @param env an explicit env map; defaults to process.env
 */
export function buildDoctorOptions(
  bundleDir: string,
  env: NodeJS.ProcessEnv = process.env,
): DoctorOptions {
  // 1. compose-workspace dir.
  const composeProject = env.DATACORE_LOCAL_COMPOSE_PROJECT ?? "datacore-local";
  const composeCacheRoot =
    env.DATACORE_LOCAL_COMPOSE_CACHE_ROOT ??
    (env.HOME ? join(env.HOME, ".datacore-local", "compose-workspaces") : undefined);
  const composeWorkspaceCandidate = composeCacheRoot
    ? join(composeCacheRoot, composeProject)
    : undefined;
  const composeWorkspaceDir = env.DATACORE_DOCTOR_COMPOSE_WORKSPACE_DIR
    ?? (composeWorkspaceCandidate && existsSync(composeWorkspaceCandidate)
      ? composeWorkspaceCandidate
      : undefined);

  // 2. Probe URLs derived from the bundle's .env.
  const bundleEnvValues = readEnvFile(join(bundleDir, ".env"));
  const runtimePort = bundleEnvValues.DATACORE_HTTP_PORT;
  const bridgePort = bundleEnvValues.DATACORE_WORKER_BRIDGE_PORT;
  const bridgeHealthUrl =
    env.DATACORE_DOCTOR_BRIDGE_HEALTH_URL
    ?? (bridgePort ? `http://127.0.0.1:${bridgePort}/health` : undefined);
  const runtimeAuthResolveUrl =
    env.DATACORE_DOCTOR_RUNTIME_AUTH_RESOLVE_URL
    ?? (runtimePort ? `http://127.0.0.1:${runtimePort}/api/v1/auth/resolve` : undefined);

  // 3. Container names derived from the compose project. The
  // DATACORE_DOCTOR_*_CONTAINER overrides win for operators who run
  // doctor against a non-default deployment topology; the
  // DATACORE_LOCAL_COMPOSE_PROJECT-based default covers the normal
  // case. doctor.ts has its own hardcoded DEFAULT_*_CONTAINER fallback
  // for when even DATACORE_LOCAL_COMPOSE_PROJECT is unset, so
  // returning undefined here is safe.
  const composeProj = env.DATACORE_LOCAL_COMPOSE_PROJECT;
  const runtimeContainerName = env.DATACORE_DOCTOR_RUNTIME_CONTAINER
    ?? (composeProj ? `${composeProj}-runtime-1` : undefined);
  const coordinatorContainerName = env.DATACORE_DOCTOR_COORDINATOR_CONTAINER
    ?? (composeProj ? `${composeProj}-coordinator-1` : undefined);
  const gatewayContainerName = env.DATACORE_DOCTOR_GATEWAY_CONTAINER
    ?? (composeProj ? `${composeProj}-gateway-1` : undefined);
  const postgresContainerName = env.DATACORE_DOCTOR_POSTGRES_CONTAINER
    ?? (composeProj ? `${composeProj}-postgres-1` : undefined);

  return {
    bundleDir,
    composeWorkspaceDir,
    bridgeHealthUrl,
    runtimeAuthResolveUrl,
    runtimeContainerName,
    coordinatorContainerName,
    gatewayContainerName,
    postgresContainerName,
  };
}
