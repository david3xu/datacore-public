#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { join } from "node:path";

import { type StopDeps, stopHelperProcess } from "./stop-helper-process";

export async function stopHostWorkerBridge(bundleDir: string, deps: StopDeps = {}): Promise<string> {
  return await stopHelperProcess({
    bundleDir,
    stateEnvKey: "DATACORE_WORKER_BRIDGE_STATE_DIR",
    defaultStateSubdir: "host-worker-bridge",
    pidFileName: "host-worker-bridge.pid",
    notRunningMessage: "Host worker bridge is not running.",
    stoppedMessage: "Host worker bridge is stopped.",
    timeoutMessagePrefix: "Host worker bridge did not stop after TERM",
  }, deps);
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  if (argv.length > 0) {
    console.error("Usage: stop-host-worker-bridge.ts");
    return 2;
  }
  const bundleDir = process.env.DATACORE_LOCAL_BUNDLE_DIR || join(import.meta.dir, "..");
  try {
    console.log(await stopHostWorkerBridge(bundleDir));
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
