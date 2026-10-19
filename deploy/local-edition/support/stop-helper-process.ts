#!/usr/bin/env bun
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { loadLocalEditionEnv } from "./local-edition-env";

export interface StopDeps {
  readonly env?: NodeJS.ProcessEnv;
  readonly isProcessAlive?: (pid: number) => boolean;
  readonly killProcess?: (pid: number, signal?: NodeJS.Signals | number) => void;
  readonly sleep?: (ms: number) => Promise<void>;
}

interface StopHelperOptions {
  readonly bundleDir: string;
  readonly stateEnvKey: string;
  readonly defaultStateSubdir: string;
  readonly pidFileName: string;
  readonly notRunningMessage: string;
  readonly stoppedMessage: string;
  readonly timeoutMessagePrefix: string;
}

function defaultIsProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function defaultKillProcess(pid: number, signal: NodeJS.Signals | number = "SIGTERM"): void {
  try {
    process.kill(pid, signal);
  } catch {
    // Missing process after reading the pid file is handled by the polling loop below.
  }
}

export async function stopHelperProcess(options: StopHelperOptions, deps: StopDeps = {}): Promise<string> {
  const env = deps.env ?? process.env;
  const isProcessAlive = deps.isProcessAlive ?? defaultIsProcessAlive;
  const killProcess = deps.killProcess ?? defaultKillProcess;
  const sleep = deps.sleep ?? Bun.sleep;

  loadLocalEditionEnv(options.bundleDir, env);
  const datacoreHome = env.DATACORE_HOME;
  if (!datacoreHome) throw new Error(`Missing DATACORE_HOME in ${join(options.bundleDir, ".env")}.`);

  const stateDir = env[options.stateEnvKey] || join(datacoreHome, options.defaultStateSubdir);
  const pidFile = join(stateDir, options.pidFileName);
  if (!existsSync(pidFile)) return options.notRunningMessage;

  const pid = Number(readFileSync(pidFile, "utf8").trim());
  if (!Number.isInteger(pid) || pid <= 0 || !isProcessAlive(pid)) {
    rmSync(pidFile, { force: true });
    return options.notRunningMessage;
  }

  killProcess(pid, "SIGTERM");
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (!isProcessAlive(pid)) {
      rmSync(pidFile, { force: true });
      return options.stoppedMessage;
    }
    await sleep(200);
  }

  throw new Error(`${options.timeoutMessagePrefix}; leaving pid file at ${pidFile}`);
}
