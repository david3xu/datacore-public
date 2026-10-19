import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { startHostWorkerBridgeProcess } from "../../../deploy/host-worker-bridge/src/start";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { parseShellEnvFile } from "@datacore/workspace-tooling/env-file";
import {
  checkHostedGeneratedFiles,
  generatedConfigDirectoryForHome,
  generateHostedConfig,
  loadHostedWorkerManifest,
  renderHostWorkerBridgeEnv,
} from "./generate";

const defaultConfigDir = generatedConfigDirectoryForHome(homedir());
const repositoryRoot = resolve(import.meta.dir, "../../..");
const generatedPresenceFile = `${JSON.stringify({
  contract: "launcher_session_heartbeat_v1",
  workers: [],
}, null, 2)}\n`;

function requirePrivateDirectory(path: string): void {
  const details = lstatSync(path);
  if (!details.isDirectory() || details.isSymbolicLink()) {
    throw new Error(`Hosted bridge config path must be a real directory: ${path}`);
  }
  if ((details.mode & 0o077) !== 0) {
    throw new Error(`Hosted bridge config directory must have mode 0700: ${path}`);
  }
}

function writePrivateFile(path: string, contents: string): void {
  writeFileSync(path, contents, { encoding: "utf8", flag: "wx", mode: 0o600 });
  chmodSync(path, 0o600);
}

function requirePrivateFile(path: string, name: string): void {
  const details = lstatSync(path);
  if (!details.isFile() || details.isSymbolicLink()) {
    throw new Error(`Hosted bridge ${name} must be a regular file: ${path}`);
  }
  if ((details.mode & 0o077) !== 0) {
    throw new Error(`Hosted bridge ${name} must have mode 0600: ${path}`);
  }
}

export function initializeHostedBridgeConfig(configDir = defaultConfigDir): string {
  const resolvedConfigDir = resolve(configDir);
  if (existsSync(resolvedConfigDir)) {
    throw new Error(`Hosted bridge config directory already exists; refusing to overwrite it: ${resolvedConfigDir}`);
  }
  mkdirSync(resolvedConfigDir, { recursive: true, mode: 0o700 });
  requirePrivateDirectory(resolvedConfigDir);

  const generated = generateHostedConfig();
  writePrivateFile(join(resolvedConfigDir, "worker-registry.json"), generated.runtimeWorkerRegistry);
  writePrivateFile(join(resolvedConfigDir, "worker-presence.json"), generatedPresenceFile);
  writePrivateFile(join(resolvedConfigDir, "bridge.env"), renderHostWorkerBridgeEnv(resolvedConfigDir));
  return resolvedConfigDir;
}

export async function startHostedBridge(configDir = defaultConfigDir): Promise<string> {
  const resolvedConfigDir = resolve(configDir);
  requirePrivateDirectory(resolvedConfigDir);
  const envPath = join(resolvedConfigDir, "bridge.env");
  const registryPath = join(resolvedConfigDir, "worker-registry.json");
  if (!existsSync(envPath) || !existsSync(registryPath)) {
    throw new Error(`Hosted bridge config is incomplete at ${resolvedConfigDir}. Initialize it with: bun run infra/hosted/config/bootstrap.ts init`);
  }
  requirePrivateFile(envPath, "env file");
  requirePrivateFile(registryPath, "registry");

  const envContents = readFileSync(envPath, "utf8");
  if (envContents.includes("<runtime-project-name>") || envContents.includes("/absolute/path/to/workspace")) {
    throw new Error(`Edit ${envPath} with the exact Runtime project/workspace mapping before starting the hosted bridge.`);
  }
  const envValues = parseShellEnvFile(envPath);
  const expectedServedAgents = loadHostedWorkerManifest().workers.map((worker) => worker.agent_id).join(",");
  if (envValues.DATACORE_WORKER_BRIDGE_SERVED_AGENTS !== expectedServedAgents) {
    throw new Error(`Update ${envPath} from the current hosted worker manifest before starting the bridge.`);
  }
  if (readFileSync(registryPath, "utf8") !== generateHostedConfig().runtimeWorkerRegistry) {
    throw new Error(`Refresh ${registryPath} from the current hosted worker manifest before starting the bridge.`);
  }

  process.env.DATACORE_PLATFORM_ENV_FILE = envPath;
  return startHostWorkerBridgeProcess({ workspaceRoot: repositoryRoot });
}

async function main(argv: readonly string[]): Promise<number> {
  const [command, configDirArg, ...extraArgs] = argv;
  if (extraArgs.length > 0) {
    console.error("Usage: bun run infra/hosted/config/bootstrap.ts init|start|check [config-directory]");
    return 2;
  }
  const configDir = configDirArg ? resolve(configDirArg) : defaultConfigDir;
  try {
    if (command === "init") {
      const path = initializeHostedBridgeConfig(configDir);
      console.log(`Created private hosted bridge config in ${path}. Fill bridge.env with Runtime credentials and project workspaces before starting.`);
      return 0;
    }
    if (command === "start") {
      console.log(await startHostedBridge(configDir));
      return 0;
    }
    if (command === "check") {
      const drift = checkHostedGeneratedFiles();
      if (drift.length > 0) {
        console.error(`Generated hosted config is stale: ${drift.join(", ")}`);
        return 1;
      }
      console.log("Generated hosted config is current.");
      return 0;
    }
    console.error("Usage: bun run infra/hosted/config/bootstrap.ts init|start|check [config-directory]");
    return 2;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
