#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { join } from "node:path";

import { main as datacoreStatusMain } from "./datacore-status";
import {
  augmentLocalEditionPath,
  loadLocalEditionEnv,
  requireCommand,
} from "./local-edition-env";
import { defaultRunner, type CommandRunner } from "./local-process";

export async function runDatacoreStatus(
  bundleDir: string,
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  runner: CommandRunner,
): Promise<number> {
  augmentLocalEditionPath(env);
  requireCommand("docker", runner);
  loadLocalEditionEnv(bundleDir, env, { clientTokens: true });
  return datacoreStatusMain(argv, env);
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const bundleDir = process.env.DATACORE_LOCAL_BUNDLE_DIR || join(import.meta.dir, "..");
  try {
    return await runDatacoreStatus(bundleDir, argv, process.env, defaultRunner);
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
