#!/usr/bin/env bun
//
// Sidecar starter for the LiteLLM cost-optimization middleware
// (deploy/local-edition/support/litellm-cost-middleware.ts). Mirrors
// the host-worker-bridge daemonize-and-probe pattern:
//
//   1. Validate env + bin contract (bun, generated/azure-cli.env,
//      DATACORE_HOME)
//   2. Default STATE_DIR + USAGE_LOG_PATH from DATACORE_HOME (the
//      install does not own these — they derive from local state)
//   3. If a prior PID exists AND is alive AND responds to /healthz,
//      treat as already-running and return success (idempotent)
import { errorMessage } from "@datacore/workspace-tooling/error-message";
//   4. Otherwise spawn the middleware DETACHED + UNREF so this
//      process can exit while the child keeps serving traffic
//   5. Probe /healthz until ready (or timeout, cleanup, error)
//
// The middleware itself writes the PID file via its writePidFile
// helper when DATACORE_COST_MIDDLEWARE_STATE_DIR is set. The parent
// process here doesn't second-guess that — when health passes, the
// PID file is on disk. Stop-side reads from the PID file directly
// via the shared stopHelperProcess helper.

import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { parseShellEnvFile } from "@datacore/workspace-tooling/env-file";

import { configureComponentLogFile } from "./component-log-paths";
import { AZURE_CLI_ENV_RELATIVE, buildBundlePath } from "./local-bundle-paths";
import { LOCAL_LOOPBACK_HOST } from "./local-loopback";
import { loadLocalEditionEnv, requireCommand } from "./local-edition-env";
import { defaultRunner, type CommandRunner } from "./local-process";

interface StartCostMiddlewareDeps {
  readonly env?: NodeJS.ProcessEnv;
  readonly runner?: CommandRunner;
  readonly spawnMiddleware?: (entrypoint: string, logFile: string, cwd: string, env: NodeJS.ProcessEnv) => number;
  readonly isProcessAlive?: (pid: number) => boolean;
  readonly killProcess?: (pid: number, signal?: NodeJS.Signals | number) => void;
  readonly probeHttp?: (url: string) => Promise<boolean>;
  readonly sleep?: (ms: number) => Promise<void>;
}

function defaultSpawnMiddleware(
  entrypoint: string,
  logFile: string,
  cwd: string,
  env: NodeJS.ProcessEnv,
): number {
  const logFd = openSync(logFile, "a");
  try {
    const child = spawn("bun", [entrypoint], {
      cwd,
      detached: true,
      env,
      stdio: ["ignore", logFd, logFd],
    });
    child.unref();
    if (!child.pid) throw new Error("Failed to start cost middleware (no child pid).");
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
    // Missing process during cleanup is treated as already stopped.
  }
}

async function defaultProbeHttp(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
    return response.ok;
  } catch {
    return false;
  }
}

async function stopExistingPid(
  pid: number,
  deps: Required<Pick<StartCostMiddlewareDeps, "isProcessAlive" | "killProcess" | "sleep">>,
): Promise<void> {
  if (!Number.isInteger(pid) || pid <= 0 || !deps.isProcessAlive(pid)) return;
  deps.killProcess(pid, "SIGTERM");
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (!deps.isProcessAlive(pid)) return;
    await deps.sleep(200);
  }
  deps.killProcess(pid, "SIGKILL");
}

export async function startCostMiddleware(bundleDir: string, deps: StartCostMiddlewareDeps = {}): Promise<string> {
  const env = deps.env ?? process.env;
  const runner = deps.runner ?? defaultRunner;
  const spawnMiddleware = deps.spawnMiddleware ?? defaultSpawnMiddleware;
  const isProcessAlive = deps.isProcessAlive ?? defaultIsProcessAlive;
  const killProcess = deps.killProcess ?? defaultKillProcess;
  const probeHttp = deps.probeHttp ?? defaultProbeHttp;
  const sleep = deps.sleep ?? Bun.sleep;

  requireCommand("bun", runner);
  loadLocalEditionEnv(bundleDir, env);

  const azureCliEnvPath = buildBundlePath(bundleDir, AZURE_CLI_ENV_RELATIVE);
  if (!existsSync(azureCliEnvPath)) {
    throw new Error(`Missing ${AZURE_CLI_ENV_RELATIVE}. Run ./install-datacore-local.sh first.`);
  }

  // loadLocalEditionEnv reads .env only; the middleware's required env
  // (DATACORE_LITELLM_UPSTREAM_URL, _API_KEY, _PROMPT_CACHE_KEY_PREFIX,
  // _DEFAULT_MAX_OUTPUT_TOKENS, _DEFAULT_REASONING_EFFORT,
  // _UPSTREAM_TIMEOUT_MS) lives in generated/azure-cli.env after the
  // 0.1.53 install populated it. Layer azure-cli.env on top of .env so
  // every required value is in the child's process env before spawn.
  // Operator-set env wins over both (Object.assign skips when caller
  // already set a value via the env parameter we received).
  const azureCliEnv = parseShellEnvFile(azureCliEnvPath);
  for (const [key, value] of Object.entries(azureCliEnv)) {
    if (!env[key]) env[key] = value;
  }

  const datacoreHome = env.DATACORE_HOME;
  if (!datacoreHome) throw new Error(`Missing DATACORE_HOME in ${join(bundleDir, ".env")}.`);

  const port = env.DATACORE_COST_MIDDLEWARE_PORT;
  if (!port) {
    throw new Error(
      "Missing DATACORE_COST_MIDDLEWARE_PORT. The install populates this from .env; re-run ./install-datacore-local.sh.",
    );
  }

  // STATE_DIR and USAGE_LOG_PATH derive from DATACORE_HOME — they are
  // local state, not credentials, so they don't live in azure-cli.env.
  const stateDir = env.DATACORE_COST_MIDDLEWARE_STATE_DIR || join(datacoreHome, "cost-middleware");
  env.DATACORE_COST_MIDDLEWARE_STATE_DIR = stateDir;
  if (env.DATACORE_COST_MIDDLEWARE_USAGE_LOG_PATH === undefined) {
    env.DATACORE_COST_MIDDLEWARE_USAGE_LOG_PATH = join(datacoreHome, "llm-usage.jsonl");
  }

  mkdirSync(stateDir, { recursive: true });
  const pidFile = join(stateDir, "cost-middleware.pid");
  const logFile = configureComponentLogFile(env, datacoreHome, "cost-middleware", "cost-middleware.log");
  const healthUrl = `http://${LOCAL_LOOPBACK_HOST}:${port}/healthz`;

  // Idempotent: if a prior PID exists, is alive, and /healthz responds,
  // return success without restarting. If the PID is alive but health
  // fails, kill it first (stale process from a previous bad config).
  if (existsSync(pidFile)) {
    const existingPid = Number.parseInt(readFileSync(pidFile, "utf8").trim(), 10);
    if (Number.isInteger(existingPid) && existingPid > 0 && isProcessAlive(existingPid)) {
      if (await probeHttp(healthUrl)) {
        return `Cost middleware already running on port ${port}.`;
      }
      await stopExistingPid(existingPid, { isProcessAlive, killProcess, sleep });
    }
    rmSync(pidFile, { force: true });
  }

  const entrypoint = join(bundleDir, "support/litellm-cost-middleware.js");
  const startedPid = spawnMiddleware(entrypoint, logFile, bundleDir, env);

  // Probe /healthz; the middleware writes its PID file early in
  // startup so failure here implies a bad config (loadConfig threw)
  // or a port collision. Either way we clean up and surface.
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (await probeHttp(healthUrl)) {
      return `Cost middleware is ready on port ${port}.`;
    }
    await sleep(1000);
  }

  await stopExistingPid(startedPid, { isProcessAlive, killProcess, sleep });
  rmSync(pidFile, { force: true });
  throw new Error(
    `Timed out waiting for cost middleware health at ${healthUrl}. ` +
      `Cleaned up pid=${startedPid}. Inspect ${logFile} for the underlying error ` +
      `(most often a missing required env var; see loadConfig in litellm-cost-middleware.ts).`,
  );
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  if (argv.length > 0) {
    console.error("Usage: start-cost-middleware.ts");
    return 2;
  }
  const bundleDir = process.env.DATACORE_LOCAL_BUNDLE_DIR || join(import.meta.dir, "..");
  try {
    console.log(await startCostMiddleware(bundleDir));
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
