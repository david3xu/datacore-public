#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { LOCAL_LOOPBACK_HOST } from "@datacore/workspace-tooling/loopback";

import { defaultRunner, type CommandRunner } from "./local-process";
import {
  augmentLocalEditionPath,
  loadLocalEditionEnv,
  requireCommand,
} from "./local-edition-env";

interface DashboardDeps {
  readonly env?: NodeJS.ProcessEnv;
  readonly runner?: CommandRunner;
  readonly spawnDashboard?: (entrypoint: string, logFile: string, cwd: string, env: NodeJS.ProcessEnv) => number;
  readonly isProcessAlive?: (pid: number) => boolean;
  readonly killProcess?: (pid: number, signal?: NodeJS.Signals | number) => void;
  readonly probeHttp?: (url: string) => Promise<boolean>;
  readonly sleep?: (ms: number) => Promise<void>;
}

function defaultSpawnDashboard(entrypoint: string, logFile: string, cwd: string, env: NodeJS.ProcessEnv): number {
  const logFd = openSync(logFile, "a");
  try {
    const child = spawn("bun", [entrypoint], {
      cwd,
      detached: true,
      env,
      stdio: ["ignore", logFd, logFd],
    });
    child.unref();
    if (!child.pid) throw new Error("Failed to start dashboard process.");
    return child.pid;
  } finally {
    closeSync(logFd);
  }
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
    // The shell implementation treats missing processes during cleanup as already stopped.
  }
}

async function defaultProbeHttp(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
    return response.ok;
  } catch {
    return false;
  }
}

async function waitForDead(pid: number, isProcessAlive: (pid: number) => boolean, sleep: (ms: number) => Promise<void>): Promise<void> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (!isProcessAlive(pid)) return;
    await sleep(50);
  }
}

async function cleanupFailedStart(
  pid: number,
  pidFile: string,
  deps: Required<Pick<DashboardDeps, "isProcessAlive" | "killProcess" | "sleep">>,
): Promise<void> {
  if (deps.isProcessAlive(pid)) {
    const killer = setTimeout(() => deps.killProcess(pid, "SIGKILL"), 2000);
    deps.killProcess(pid, "SIGTERM");
    await waitForDead(pid, deps.isProcessAlive, deps.sleep);
    clearTimeout(killer);
  }
  rmSync(pidFile, { force: true });
}

export async function startDashboard(bundleDir: string, deps: DashboardDeps = {}): Promise<string> {
  const env = deps.env ?? process.env;
  const runner = deps.runner ?? defaultRunner;
  const spawnDashboard = deps.spawnDashboard ?? defaultSpawnDashboard;
  const isProcessAlive = deps.isProcessAlive ?? defaultIsProcessAlive;
  const killProcess = deps.killProcess ?? defaultKillProcess;
  const probeHttp = deps.probeHttp ?? defaultProbeHttp;
  const sleep = deps.sleep ?? Bun.sleep;

  augmentLocalEditionPath(env);
  requireCommand("bun", runner);
  loadLocalEditionEnv(bundleDir, env, { clientTokens: true });

  const datacoreHome = env.DATACORE_HOME;
  if (!datacoreHome) throw new Error(`Missing DATACORE_HOME in ${join(bundleDir, ".env")}.`);
  const stateDir = env.DATACORE_DASHBOARD_STATE_DIR || join(datacoreHome, "dashboard");
  mkdirSync(stateDir, { recursive: true });
  const pidFile = join(stateDir, "dashboard.pid");
  const logFile = join(stateDir, "dashboard.log");

  if (existsSync(pidFile)) {
    const existing = Number(readFileSync(pidFile, "utf8").trim());
    if (Number.isInteger(existing) && existing > 0 && isProcessAlive(existing)) {
      return `Dashboard is already running (pid=${existing}).`;
    }
    rmSync(pidFile, { force: true });
  }

  const dashboardPort = env.DATACORE_DASHBOARD_PORT || "5173";
  const dashboardHost = env.DATACORE_DASHBOARD_HOST || LOCAL_LOOPBACK_HOST;
  env.DATACORE_DASHBOARD_PORT = dashboardPort;
  env.DATACORE_DASHBOARD_HOST = dashboardHost;

  const pid = spawnDashboard(join(bundleDir, "support/dashboard-server.js"), logFile, bundleDir, env);
  writeFileSync(pidFile, `${pid}\n`, "utf8");

  for (let attempt = 0; attempt < 25; attempt += 1) {
    if (await probeHttp(`http://${dashboardHost}:${dashboardPort}/`)) {
      return `Dashboard listening at http://${dashboardHost}:${dashboardPort} (pid=${pid})`;
    }
    if (!isProcessAlive(pid)) {
      rmSync(pidFile, { force: true });
      throw new Error(`Dashboard process exited during startup. See ${logFile} for detail.`);
    }
    await sleep(200);
  }

  await cleanupFailedStart(pid, pidFile, { isProcessAlive, killProcess, sleep });
  throw new Error(`Dashboard did not become reachable within 5s; cleaned up pid=${pid}. See ${logFile}.`);
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  if (argv.length > 0) {
    console.error("Usage: start-dashboard.ts");
    return 2;
  }
  const bundleDir = process.env.DATACORE_LOCAL_BUNDLE_DIR || join(import.meta.dir, "..");
  try {
    console.log(await startDashboard(bundleDir));
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
