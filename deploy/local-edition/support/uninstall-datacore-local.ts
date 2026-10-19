#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { parseShellEnvFile } from "@datacore/workspace-tooling/env-file";

import { stopDashboard } from "./stop-dashboard";
import { stopHostWorkerBridge } from "./stop-host-worker-bridge";
import { runCompose as compose } from "./local-compose-command";
import { defaultRunner, requireCommand, type CommandRunner } from "./local-process";
interface UninstallLocalEditionDeps {
  readonly stopDashboard?: (bundleDir: string) => Promise<string>;
  readonly stopHostWorkerBridge?: (bundleDir: string) => Promise<string>;
}

export async function uninstallLocalEdition(
  bundleDir: string,
  argv: readonly string[],
  runner: CommandRunner = defaultRunner,
  deps: UninstallLocalEditionDeps = {},
): Promise<void> {
  const stopDashboardDirect = deps.stopDashboard ?? ((dir) => stopDashboard(dir));
  const stopHostBridge = deps.stopHostWorkerBridge ?? ((dir) => stopHostWorkerBridge(dir));
  requireCommand("docker", runner);
  const purgeData = argv[0] === "--purge-data";
  const envPath = join(bundleDir, ".env");
  const hasLocalEnv = existsSync(envPath);
  const datacoreHome = hasLocalEnv ? parseShellEnvFile(envPath).DATACORE_HOME?.trim() : undefined;

  if (hasLocalEnv) {
    await stopDashboardDirect(bundleDir);
    await stopHostBridge(bundleDir);
  }

  compose(bundleDir, ["-f", "docker-compose.yml", "down", "--remove-orphans"], runner);

  if (purgeData && datacoreHome && existsSync(datacoreHome)) {
    rmSync(datacoreHome, { force: true, recursive: true });
    console.log(`Removed local Datacore data at ${datacoreHome}`);
  } else {
    console.log("Local Datacore data kept.");
  }

  console.log("Datacore Local Edition containers removed.");
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const bundleDir = process.env.DATACORE_LOCAL_BUNDLE_DIR || join(import.meta.dir, "..");
  try {
    await uninstallLocalEdition(bundleDir, argv);
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
