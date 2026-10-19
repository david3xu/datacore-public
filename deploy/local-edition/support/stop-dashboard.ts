#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { join } from "node:path";

import { type StopDeps, stopHelperProcess } from "./stop-helper-process";

export async function stopDashboard(bundleDir: string, deps: StopDeps = {}): Promise<string> {
  return await stopHelperProcess({
    bundleDir,
    stateEnvKey: "DATACORE_DASHBOARD_STATE_DIR",
    defaultStateSubdir: "dashboard",
    pidFileName: "dashboard.pid",
    notRunningMessage: "Dashboard is not running.",
    stoppedMessage: "Dashboard is stopped.",
    timeoutMessagePrefix: "Dashboard did not stop after TERM",
  }, deps);
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  if (argv.length > 0) {
    console.error("Usage: stop-dashboard.ts");
    return 2;
  }
  const bundleDir = process.env.DATACORE_LOCAL_BUNDLE_DIR || join(import.meta.dir, "..");
  try {
    console.log(await stopDashboard(bundleDir));
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
