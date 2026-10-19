#!/usr/bin/env bun
import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { LOCAL_LOOPBACK_HOST } from "@datacore/workspace-tooling/loopback";
import { expandHomePath } from "@datacore/workspace-tooling/paths";
import { parseShellEnvFile } from "@datacore/workspace-tooling/env-file";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import { resolveWorkerRuntimeIdentity } from "@datacore/worker-runtime";
import { dirname, join, resolve } from "node:path";

import { configureComponentLogFile } from "../../local-edition/support/component-log-paths";

type CommandResult = { readonly status: number | null; readonly signal?: NodeJS.Signals | null; readonly stdout?: string; readonly stderr?: string };
type CommandRunner = (command: string, args: readonly string[], options?: { readonly cwd?: string; readonly capture?: boolean }) => CommandResult;

interface StartBridgeDeps {
  readonly env?: NodeJS.ProcessEnv;
  readonly runner?: CommandRunner;
  readonly spawnBridge?: (entrypoint: string, logFile: string, cwd: string, env: NodeJS.ProcessEnv) => number;
  readonly isProcessAlive?: (pid: number) => boolean;
  readonly killProcess?: (pid: number, signal?: NodeJS.Signals | number) => void;
  readonly probeHttp?: (url: string) => Promise<boolean>;
  readonly resolveRuntimeIdentity?: (runtimeUrl: string, runtimeToken: string) => Promise<string>;
  readonly sleep?: (ms: number) => Promise<void>;
}

interface StartBridgeOptions {
  readonly bridgeRoot?: string;
  readonly workspaceRoot?: string;
}

const sourceBridgeRoot = resolve(import.meta.dir, "..");
const sourceWorkspaceRoot = resolve(sourceBridgeRoot, "../..");

function defaultRunner(command: string, args: readonly string[], options: { readonly cwd?: string; readonly capture?: boolean } = {}): CommandResult {
  const result = spawnSync(command, [...args], {
    cwd: options.cwd,
    encoding: options.capture ? "utf8" : undefined,
    stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
  });
  if (result.error) throw result.error;
  // stdout/stderr are Buffers unless an encoding was set, and the encoding here
  // is conditional on options.capture, so normalise rather than assume string.
  return {
    status: result.status,
    signal: result.signal,
    stdout: result.stdout ? String(result.stdout) : "",
    stderr: result.stderr ? String(result.stderr) : "",
  };
}

function requireCommand(command: string, runner: CommandRunner): void {
  const result = runner("sh", ["-lc", "command -v \"$1\" >/dev/null 2>&1", "sh", command], { capture: true });
  if (result.status !== 0) throw new Error(`Required command not found: ${command}`);
}

function requireProjectWorkspaces(value: string | undefined, envFile: string): string {
  // Values arrive logical (quote-stripped) via parseShellEnvFile, so a
  // plain trim suffices here. History: the 0.1.64 install crashed when
  // this function JSON.parsed the RAW single-quoted value from the
  // verbatim parser; the durable fix is reading the env file through
  // the logical shell-env reader.
  const trimmed = value?.trim() ?? "";
  if (!trimmed) {
    throw new Error(`DATACORE_WORKER_PROJECT_WORKSPACES must be set in ${envFile}; map each Runtime project to an explicit host workspace path.`);
  }

  const parsed: unknown = JSON.parse(trimmed);
  if (!isJsonObject(parsed) || Object.keys(parsed).length === 0) {
    throw new Error("DATACORE_WORKER_PROJECT_WORKSPACES must be a non-empty JSON object mapping project names to workspace paths.");
  }
  for (const [project, workspace] of Object.entries(parsed)) {
    if (!project.trim() || typeof workspace !== "string" || !workspace.trim()) {
      throw new Error("DATACORE_WORKER_PROJECT_WORKSPACES must map non-empty project names to non-empty workspace paths.");
    }
  }
  return trimmed;
}

function defaultRuntimeDataDir(env: NodeJS.ProcessEnv, workspaceRoot: string): string {
  const datacoreHome = env.DATACORE_HOME?.trim();
  if (datacoreHome) {
    return join(expandHomePath(datacoreHome), "runtime");
  }

  const localEditionRuntime = join(homedir(), ".datacore-local", "runtime");
  if (existsSync(localEditionRuntime)) {
    return localEditionRuntime;
  }

  return env.DATACORE_RUNTIME_DATA_DIR?.trim() || join(workspaceRoot, "deploy/compose/runtime-data");
}

function defaultSpawnBridge(entrypoint: string, logFile: string, cwd: string, env: NodeJS.ProcessEnv): number {
  const logFd = openSync(logFile, "a");
  try {
    const child = spawn("bun", [entrypoint], {
      cwd,
      detached: true,
      env,
      stdio: ["ignore", logFd, logFd],
    });
    child.unref();
    if (!child.pid) throw new Error("Failed to start host worker bridge.");
    return child.pid;
  } finally {
    closeSync(logFd);
  }
}

function resolveBridgeEntrypoint(bridgeRoot: string): string {
  const compiledEntrypoint = join(bridgeRoot, "src/bridge.js");
  return existsSync(compiledEntrypoint) ? compiledEntrypoint : join(bridgeRoot, "src/bridge.ts");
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
    // Missing processes are treated as already stopped during startup cleanup.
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

async function defaultResolveRuntimeIdentity(runtimeUrl: string, runtimeToken: string): Promise<string> {
  return resolveWorkerRuntimeIdentity(runtimeUrl, runtimeToken);
}

async function stopExistingPid(
  pid: number,
  deps: Required<Pick<StartBridgeDeps, "isProcessAlive" | "killProcess" | "sleep">>,
): Promise<void> {
  if (!Number.isInteger(pid) || pid <= 0 || !deps.isProcessAlive(pid)) return;
  deps.killProcess(pid, "SIGTERM");
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (!deps.isProcessAlive(pid)) return;
    await deps.sleep(200);
  }
  deps.killProcess(pid, "SIGKILL");
}

export async function startHostWorkerBridgeProcess(options: StartBridgeOptions = {}, deps: StartBridgeDeps = {}): Promise<string> {
  const bridgeRoot = options.bridgeRoot ?? sourceBridgeRoot;
  const workspaceRoot = options.workspaceRoot ?? sourceWorkspaceRoot;
  const env = deps.env ?? process.env;
  const runner = deps.runner ?? defaultRunner;
  const spawnBridge = deps.spawnBridge ?? defaultSpawnBridge;
  const isProcessAlive = deps.isProcessAlive ?? defaultIsProcessAlive;
  const killProcess = deps.killProcess ?? defaultKillProcess;
  const probeHttp = deps.probeHttp ?? defaultProbeHttp;
  const resolveRuntimeIdentity = deps.resolveRuntimeIdentity ?? defaultResolveRuntimeIdentity;
  const sleep = deps.sleep ?? Bun.sleep;

  requireCommand("bun", runner);
  requireCommand("curl", runner);

  const envFile = env.DATACORE_PLATFORM_ENV_FILE || join(workspaceRoot, ".env");
  if (!existsSync(envFile)) throw new Error(`Missing env file: ${envFile}`);
  // Logical read: the spawned bridge must see what a shell source
  // would produce (quote-stripped values), not raw file bytes.
  Object.assign(env, parseShellEnvFile(envFile));

  if ((env.DATACORE_WORKER_BRIDGE_POLL_ENABLED ?? "").trim() === "true") {
    const runtimeUrl = env.DATACORE_RUNTIME_URL?.trim();
    const runtimeToken = env.DATACORE_RUNTIME_BEARER_TOKEN?.trim();
    const sourceAgentId = env.DATACORE_WORKER_BRIDGE_AGENT_ID?.trim();
    // DATACORE_WORKER_BRIDGE_POLL_PROJECT is deliberately optional. Unset means
    // the poller lists intents across every project, which is how the Local
    // Edition's single proxy bridge serves all its mapped projects. Requiring it
    // here made every stock Local Edition install fail at bridge start.
    if (!runtimeUrl || !runtimeToken || !sourceAgentId) {
      throw new Error(
        "Pull dispatch requires DATACORE_RUNTIME_URL, DATACORE_RUNTIME_BEARER_TOKEN, and DATACORE_WORKER_BRIDGE_AGENT_ID before the bridge starts.",
      );
    }
    const authenticatedAgentId = await resolveRuntimeIdentity(runtimeUrl, runtimeToken);
    if (authenticatedAgentId !== sourceAgentId) {
      throw new Error(
        `Bridge Runtime token resolves to ${authenticatedAgentId}, but DATACORE_WORKER_BRIDGE_AGENT_ID is ${sourceAgentId}. Refusing to spawn workers with an outcome credential Runtime will reject.`,
      );
    }
  }

  // Under DATACORE_HOME, not inside the bundle: the bundle is overwritten on
  // every upgrade, which would destroy the worker session logs the run depends
  // on for evidence. Mirrors defaultBridgeStateDir() in bridge.ts.
  const configuredStateDir = env.DATACORE_WORKER_BRIDGE_STATE_DIR?.trim();
  const datacoreHome = env.DATACORE_HOME?.trim()
    ? expandHomePath(env.DATACORE_HOME.trim())
    : undefined;
  if (datacoreHome) env.DATACORE_HOME = datacoreHome;
  const stateDir = configuredStateDir
    ? expandHomePath(configuredStateDir)
    : (datacoreHome
      ? join(datacoreHome, "host-worker-bridge")
      : join(workspaceRoot, "deploy/compose/host-worker-bridge"));
  const pidFile = join(stateDir, "host-worker-bridge.pid");
  const logFile = datacoreHome
    ? configureComponentLogFile(env, datacoreHome, "host-worker-bridge", "host-worker-bridge.log")
    : join(stateDir, "host-worker-bridge.log");
  const bridgeToken = env.DATACORE_WORKER_BRIDGE_TOKEN?.trim() || "";
  if (!bridgeToken) throw new Error(`DATACORE_WORKER_BRIDGE_TOKEN must be set in ${envFile}`);

  const bridgePort = env.DATACORE_WORKER_BRIDGE_PORT || "43196";
  const healthUrl = `http://${LOCAL_LOOPBACK_HOST}:${bridgePort}/health`;
  mkdirSync(stateDir, { recursive: true });

  if (existsSync(pidFile)) {
    const existingPid = Number.parseInt(readFileSync(pidFile, "utf8").trim(), 10);
    if (Number.isInteger(existingPid) && existingPid > 0 && isProcessAlive(existingPid)) {
      if (await probeHttp(healthUrl)) return `Host worker bridge already running on port ${bridgePort}.`;
      await stopExistingPid(existingPid, { isProcessAlive, killProcess, sleep });
    }
    rmSync(pidFile, { force: true });
  }

  env.DATACORE_WORKER_BRIDGE_PORT = bridgePort;
  env.DATACORE_WORKER_BRIDGE_STATE_DIR = stateDir;
  const runtimeDataDir = defaultRuntimeDataDir(env, workspaceRoot);
  env.DATACORE_WORKER_PRESENCE_PATH ||= join(runtimeDataDir, "worker-presence.json");
  env.DATACORE_WORKER_REGISTRY_PATH ||= join(runtimeDataDir, "worker-registry.json");
  env.DATACORE_CLI_WORKER_ROOT ||= workspaceRoot;
  env.DATACORE_WORKER_PROJECT_WORKSPACES = requireProjectWorkspaces(env.DATACORE_WORKER_PROJECT_WORKSPACES, envFile);

  const startedPid = spawnBridge(resolveBridgeEntrypoint(bridgeRoot), logFile, workspaceRoot, env);
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (await probeHttp(healthUrl)) return `Host worker bridge is ready on port ${bridgePort}.`;
    await sleep(1000);
  }

  await stopExistingPid(startedPid, { isProcessAlive, killProcess, sleep });
  rmSync(pidFile, { force: true });
  // The bridge's own log says why it never listened (a startup check, a
  // missing launcher). Without it a CI run only reported the timeout.
  let logTail = "";
  try {
    const lines = readFileSync(logFile, "utf8").trimEnd().split("\n");
    logTail = `\nLast lines of ${logFile}:\n${lines.slice(-40).join("\n")}`;
  } catch {
    logTail = `\nNo bridge log at ${logFile}.`;
  }
  throw new Error(`Timed out waiting for host worker bridge health at ${healthUrl}\nHost worker bridge did not become reachable; cleaned up pid=${startedPid}.${logTail}`);
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  if (argv.length > 0) {
    console.error("Usage: start.ts");
    return 2;
  }
  try {
    console.log(await startHostWorkerBridgeProcess());
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
