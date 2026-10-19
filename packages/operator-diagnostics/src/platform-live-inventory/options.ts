import { join } from "node:path";

import { readShellEnvFileOrEmpty } from "@datacore/workspace-tooling/env-file";

import { requireEnvValue } from "../env.ts";
import { requireServiceBaseUrlFromEnv } from "../service-endpoints.ts";
import { PLATFORM_LIVE_INVENTORY_DISPLAY_COMMAND } from "../script-surface.ts";
import type { ComponentName, Options } from "./types";

export function usage(): string {
  return `Usage: ${PLATFORM_LIVE_INVENTORY_DISPLAY_COMMAND} [--require-core] [--json]

Inventories the live local platform without restarting anything. It probes:
Runtime, Coordinator, Gateway, provider stub, and host worker bridge.

Options:
  --require-core  Exit non-zero unless Runtime, Coordinator, Gateway, and bridge are healthy.
  --json          Print only the JSON summary.
  --help          Show this help text.`;
}

interface ComponentBinding {
  readonly name: ComponentName;
  readonly urlEnvKey: string;
  readonly portEnvKey: string;
}

const COMPONENTS: readonly ComponentBinding[] = [
  { name: "runtime", urlEnvKey: "DATACORE_RUNTIME_URL", portEnvKey: "DATACORE_HTTP_PORT" },
  { name: "coordinator", urlEnvKey: "DATACORE_COORDINATOR_URL", portEnvKey: "COORDINATOR_HTTP_PORT" },
  { name: "gateway", urlEnvKey: "DATACORE_GATEWAY_URL", portEnvKey: "GATEWAY_HTTP_PORT" },
  { name: "provider", urlEnvKey: "DATACORE_PROVIDER_URL", portEnvKey: "PROVIDER_STUB_PORT" },
  { name: "bridge", urlEnvKey: "DATACORE_WORKER_BRIDGE_URL", portEnvKey: "DATACORE_WORKER_BRIDGE_PORT" },
];

function requireComponentUrl(binding: ComponentBinding): string {
  return requireServiceBaseUrlFromEnv(
    process.env,
    [binding.urlEnvKey],
    binding.portEnvKey,
    `${binding.urlEnvKey} or ${binding.portEnvKey} must be set explicitly for component "${binding.name}".`,
  );
}

export function defaultOptions(argv: readonly string[], rootDir: string): Options | "help" {
  let requireCore = false;
  let jsonOnly = false;
  for (const arg of argv) {
    if (arg === "--require-core") requireCore = true;
    else if (arg === "--json") jsonOnly = true;
    else if (arg === "--help" || arg === "-h") return "help";
    else throw new Error(`Unknown option: ${arg}`);
  }
  const artifactDir = requireEnvValue("DATACORE_PLATFORM_INVENTORY_ARTIFACT_DIR");
  const composeProject = requireEnvValue("DATACORE_PLATFORM_COMPOSE_PROJECT");
  return {
    rootDir,
    artifactDir,
    requireCore,
    jsonOnly,
    composeProject,
    components: COMPONENTS.map((binding) => [binding.name, requireComponentUrl(binding)] as [string, string]),
  };
}

export function loadEnvFile(rootDir: string): void {
  const envFile = process.env.DATACORE_PLATFORM_ENV_FILE ?? join(rootDir, ".env");
  const values = readShellEnvFileOrEmpty(envFile);
  for (const [key, value] of Object.entries(values)) {
    if (!process.env[key]) process.env[key] = value;
  }
}
