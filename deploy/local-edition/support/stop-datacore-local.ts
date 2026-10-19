#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { join } from "node:path";

import { stopCostMiddleware } from "./stop-cost-middleware";
import { stopDashboard } from "./stop-dashboard";
import { stopHostWorkerBridge } from "./stop-host-worker-bridge";
import { runCompose as compose } from "./local-compose-command";
import { defaultRunner, requireCommand, type CommandRunner } from "./local-process";
interface StopLocalEditionDeps {
  readonly stopDashboard?: (bundleDir: string) => Promise<string>;
  readonly stopHostWorkerBridge?: (bundleDir: string) => Promise<string>;
  readonly stopCostMiddleware?: (bundleDir: string) => Promise<string>;
}

async function stopHelper(stop: () => Promise<string>, failureMessage: string): Promise<boolean> {
  try {
    await stop();
    return true;
  } catch {
    console.error(failureMessage);
    return false;
  }
}

export async function stopLocalEdition(
  bundleDir: string,
  runner: CommandRunner = defaultRunner,
  deps: StopLocalEditionDeps = {},
): Promise<void> {
  const stopDashboardDirect = deps.stopDashboard ?? ((dir) => stopDashboard(dir));
  const stopHostBridge = deps.stopHostWorkerBridge ?? ((dir) => stopHostWorkerBridge(dir));
  const stopCost = deps.stopCostMiddleware ?? ((dir) => stopCostMiddleware(dir));
  requireCommand("docker", runner);
  let helperStopFailed = false;

  if (!await stopHelper(() => stopDashboardDirect(bundleDir), "Dashboard shutdown failed.")) helperStopFailed = true;
  if (!await stopHelper(() => stopCost(bundleDir), "Cost middleware shutdown failed.")) helperStopFailed = true;
  if (!await stopHelper(() => stopHostBridge(bundleDir), "Host worker bridge shutdown failed.")) helperStopFailed = true;

  compose(bundleDir, ["-f", "docker-compose.yml", "stop"], runner);

  if (helperStopFailed) {
    throw new Error("Datacore Local Edition compose services stopped, but one or more host-managed helpers failed to stop.");
  }

  console.log("Datacore Local Edition is stopped.");
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  if (argv.length > 0) {
    console.error("Usage: stop-datacore-local.ts");
    return 2;
  }
  const bundleDir = process.env.DATACORE_LOCAL_BUNDLE_DIR || join(import.meta.dir, "..");
  try {
    await stopLocalEdition(bundleDir);
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
