#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { join } from "node:path";

import { type StopDeps, stopHelperProcess } from "./stop-helper-process";

export async function stopCostMiddleware(bundleDir: string, deps: StopDeps = {}): Promise<string> {
  return await stopHelperProcess(
    {
      bundleDir,
      stateEnvKey: "DATACORE_COST_MIDDLEWARE_STATE_DIR",
      defaultStateSubdir: "cost-middleware",
      pidFileName: "cost-middleware.pid",
      notRunningMessage: "Cost middleware is not running.",
      stoppedMessage: "Cost middleware is stopped.",
      timeoutMessagePrefix: "Cost middleware did not stop after TERM",
    },
    deps,
  );
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  if (argv.length > 0) {
    console.error("Usage: stop-cost-middleware.ts");
    return 2;
  }
  const bundleDir = process.env.DATACORE_LOCAL_BUNDLE_DIR || join(import.meta.dir, "..");
  try {
    console.log(await stopCostMiddleware(bundleDir));
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
