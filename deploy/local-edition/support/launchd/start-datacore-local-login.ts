#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { join } from "node:path";

import { defaultRunner, type CommandRunner } from "../local-process";
import { resolveLocalEditionCommand } from "../local-edition-env";

interface LoginDeps {
  readonly runner?: CommandRunner;
  readonly resolveCommand?: (command: string) => string | undefined;
  readonly sleep?: (milliseconds: number) => Promise<void>;
}

async function waitForDocker(dockerCommand: string, runner: CommandRunner, sleep: (milliseconds: number) => Promise<void>): Promise<void> {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (runner(dockerCommand, ["info"], { capture: true }).status === 0) return;
    await sleep(2000);
  }
  throw new Error("Timed out waiting for Docker daemon.");
}

export async function startDatacoreLocalLogin(
  bundleDir: string,
  env: NodeJS.ProcessEnv = process.env,
  deps: LoginDeps = {},
): Promise<number> {
  env.DATACORE_LOCAL_BUNDLE_DIR = bundleDir;
  const runner = deps.runner ?? defaultRunner;
  const resolveCommand = deps.resolveCommand ?? ((command: string) => resolveLocalEditionCommand(command, env));
  const sleep = deps.sleep ?? Bun.sleep;

  const dockerCommand = resolveCommand("docker");
  if (!dockerCommand) throw new Error("Datacore Local Edition autostart could not find docker.");

  if (runner(dockerCommand, ["info"], { capture: true }).status !== 0) {
    const colimaCommand = resolveCommand("colima");
    if (!colimaCommand) {
      throw new Error("Datacore Local Edition autostart could not find a running Docker daemon or colima.");
    }
    const colimaResult = runner(colimaCommand, ["start"]);
    if (colimaResult.status !== 0) return colimaResult.status ?? 1;
  }

  await waitForDocker(dockerCommand, runner, sleep);
  const startResult = runner(join(bundleDir, "start-datacore-local.sh"), []);
  return startResult.status ?? 1;
}

export async function main(): Promise<number> {
  const bundleDir = process.env.DATACORE_LOCAL_BUNDLE_DIR || join(import.meta.dir, "../..");
  try {
    return await startDatacoreLocalLogin(bundleDir, process.env);
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
