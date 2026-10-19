#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { join } from "node:path";

import { expandHomePath } from "@datacore/workspace-tooling/paths";

import { configureComponentLogFile } from "./component-log-paths";
import { defaultRunner, type CommandRunner } from "./local-process";
import { buildLocalHttpBaseUrl } from "./local-loopback";
import { buildPresencePath, buildRegistryPath } from "./local-runtime-state";
import {
  loadLocalEditionEnv,
  requireCommand,
  runCommand,
} from "./local-edition-env";

interface StartHostWorkerBridgeDeps {
  readonly env?: NodeJS.ProcessEnv;
  readonly runner?: CommandRunner;
}

export function startHostWorkerBridge(bundleDir: string, deps: StartHostWorkerBridgeDeps = {}): void {
  const env = deps.env ?? process.env;
  const runner = deps.runner ?? defaultRunner;

  requireCommand("bun", runner);
  requireCommand("curl", runner);
  loadLocalEditionEnv(bundleDir, env);

  const datacoreHome = env.DATACORE_HOME?.trim()
    ? expandHomePath(env.DATACORE_HOME.trim())
    : undefined;
  const httpPort = env.DATACORE_HTTP_PORT;
  if (!datacoreHome) throw new Error(`Missing DATACORE_HOME in ${join(bundleDir, ".env")}.`);
  if (!httpPort) throw new Error(`Missing DATACORE_HTTP_PORT in ${join(bundleDir, ".env")}.`);
  const runtimeBearerToken = env.DATACORE_RUNTIME_BEARER_TOKEN?.trim();
  if (!runtimeBearerToken) {
    throw new Error(`Missing DATACORE_RUNTIME_BEARER_TOKEN in ${join(bundleDir, ".env")}. Re-run install to mint the host-worker-bridge credential.`);
  }

  env.DATACORE_HOME = datacoreHome;
  env.DATACORE_PLATFORM_ENV_FILE = join(bundleDir, ".env");
  env.DATACORE_WORKER_BRIDGE_STATE_DIR = env.DATACORE_WORKER_BRIDGE_STATE_DIR?.trim()
    ? expandHomePath(env.DATACORE_WORKER_BRIDGE_STATE_DIR.trim())
    : join(datacoreHome, "host-worker-bridge");
  env.DATACORE_WORKER_PRESENCE_PATH = buildPresencePath(datacoreHome);
  env.DATACORE_WORKER_REGISTRY_PATH = buildRegistryPath(datacoreHome);
  env.DATACORE_WORKER_PRESENCE_UPDATER = join(bundleDir, "support/update-worker-presence.js");
  env.DATACORE_CLI_WORKER_ROOT = bundleDir;
  env.DATACORE_RUNTIME_URL = buildLocalHttpBaseUrl(httpPort);
  // configureBridgeDispatch minted this token for DATACORE_WORKER_BRIDGE_AGENT_ID.
  // Replacing it with the Coordinator token makes every bridge-authored outcome
  // fail Runtime's source-match check after the worker has already spawned.
  env.DATACORE_RUNTIME_BEARER_TOKEN = runtimeBearerToken;
  configureComponentLogFile(env, datacoreHome, "host-worker-bridge", "host-worker-bridge.log");

  runCommand("bun", [join(bundleDir, "support/host-worker-bridge/src/start.js")], runner);
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  if (argv.length > 0) {
    console.error("Usage: start-host-worker-bridge.ts");
    return 2;
  }
  const bundleDir = process.env.DATACORE_LOCAL_BUNDLE_DIR || join(import.meta.dir, "..");
  try {
    startHostWorkerBridge(bundleDir);
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
