import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import type { BridgeRunOptions } from "./bridge-command";
import { requireValue } from "@datacore/workspace-tooling/cli-args";
import {
  DEFAULT_SERVER_NAME,
  defaultBackupsDir,
  defaultClaudeDesktopConfigPath,
  defaultGeneratedClaudeDesktopConfigPath,
} from "../../local-entry/constants";
import { loadRootEnvValues } from "../../local-entry/root-env";
import { runBridgeFlow, runVerifyFlow, runWriteFlow, type VerifyRunOptions, type WriteRunOptions } from "./run-flows";
import { discoverActiveWorkspaces } from "../../local-entry/active-workspace";
import { selectActiveWorkspace } from "../../local-entry/active-workspace-selection.ts";
import type { ActiveWorkspaceSelection } from "../../local-entry/active-workspace-types.ts";

const DEFAULT_COMMAND_CANDIDATES = ["npx", "/opt/homebrew/bin/npx", "/usr/local/bin/npx"] as const;

function usage(): string {
  return [
    "Usage:",
    "  run.ts write [--apply] [--output <path>] [--output-dir <path>] [--backup-dir <path>] [--server-name <name>] [--help]",
    "  run.ts verify [--config-path <path>] [--output-dir <path>] [--server-name <name>] [--help]",
    "  run.ts bridge [--help]",
  ].join("\n");
}

export function bridgeUsage(): string {
  return [
    "Usage: bash scripts/claude-desktop-datacore-mcp.sh [--help]",
    "",
    "Launches mcp-remote for the Datacore Runtime MCP endpoint using the",
    "basic local-entry Claude Desktop token.",
  ].join("\n");
}

function resolveRootDir(): string {
  return resolve(process.env.DATACORE_PLATFORM_ROOT || process.cwd());
}

function resolveArtifactDir(rootDir: string, value: string | undefined): string {
  return resolve(value || join(rootDir, ".tmp", "basic-local-entry"));
}

function resolveBridgeScript(rootDir: string): string {
  return process.env.DATACORE_BASIC_LOCAL_ENTRY_BRIDGE || join(rootDir, "scripts", "claude-desktop-datacore-mcp.sh");
}

function defaultVerifyConfigPath(artifactDir: string, homeDir: string | undefined): string {
  const generatedPath = defaultGeneratedClaudeDesktopConfigPath(artifactDir);
  return existsSync(generatedPath) ? generatedPath : defaultClaudeDesktopConfigPath(homeDir);
}

function requireActiveWorkspace(): ActiveWorkspaceSelection {
  return selectActiveWorkspace(discoverActiveWorkspaces());
}

function envForActiveWorkspace(rootDir: string, activeWorkspace: ActiveWorkspaceSelection): NodeJS.ProcessEnv {
  const env = loadRootEnvValues(rootDir);
  return {
    ...env,
    DATACORE_RUNTIME_URL: activeWorkspace.runtimeBaseUrl,
    DATACORE_HTTP_BASE_URL: activeWorkspace.runtimeBaseUrl,
    DATACORE_RUNTIME_MCP_URL: activeWorkspace.runtimeMcpUrl,
  };
}

function defaultArtifactDir(activeWorkspace: ActiveWorkspaceSelection): string {
  return activeWorkspace.generatedDir;
}

function tokenEnvPathFor(activeWorkspace: ActiveWorkspaceSelection): string {
  return process.env.DATACORE_BASIC_LOCAL_ENTRY_TOKEN_ENV || activeWorkspace.tokenEnvPath;
}

function parseBridgeArgs(argv: readonly string[]): BridgeRunOptions | null {
  for (const arg of argv) {
    if (arg === "--help") {
      console.log(bridgeUsage());
      return null;
    }
    throw new Error(`Unknown option: ${arg}`);
  }

  const rootDir = resolveRootDir();
  const activeWorkspace = requireActiveWorkspace();
  const env = envForActiveWorkspace(rootDir, activeWorkspace);
  return {
    rootDir,
    tokenEnvPath: tokenEnvPathFor(activeWorkspace),
    env,
    commandCandidates: DEFAULT_COMMAND_CANDIDATES,
  };
}

function parseWriteArgs(argv: readonly string[]): WriteRunOptions | null {
  const rootDir = resolveRootDir();
  const activeWorkspace = requireActiveWorkspace();
  let artifactDir = defaultArtifactDir(activeWorkspace);
  let apply = false;
  let backupDir = defaultBackupsDir(artifactDir);
  let outputPath = "";
  let serverName = DEFAULT_SERVER_NAME;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    switch (arg) {
      case "--apply":
        apply = true;
        break;
      case "--output":
        outputPath = requireValue(argv, index);
        index += 1;
        break;
      case "--output-dir":
        artifactDir = resolveArtifactDir(rootDir, requireValue(argv, index));
        backupDir = defaultBackupsDir(artifactDir);
        index += 1;
        break;
      case "--backup-dir":
        backupDir = resolve(requireValue(argv, index));
        index += 1;
        break;
      case "--server-name":
        serverName = requireValue(argv, index);
        index += 1;
        break;
      case "--help":
        console.log(usage());
        return null;
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }

  const resolvedOutputPath = outputPath
    ? resolve(outputPath)
    : apply
      ? defaultClaudeDesktopConfigPath(process.env.HOME)
      : defaultGeneratedClaudeDesktopConfigPath(artifactDir);

  return {
    rootDir,
    artifactDir,
    apply,
    backupDir,
    outputPath: resolvedOutputPath,
    serverName,
    bridgeScript: resolveBridgeScript(rootDir),
    tokenEnvPath: tokenEnvPathFor(activeWorkspace),
  };
}

function parseVerifyArgs(argv: readonly string[]): VerifyRunOptions | null {
  const rootDir = resolveRootDir();
  const activeWorkspace = requireActiveWorkspace();
  let artifactDir = defaultArtifactDir(activeWorkspace);
  let configPath = "";
  let serverName = DEFAULT_SERVER_NAME;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    switch (arg) {
      case "--config-path":
        configPath = requireValue(argv, index);
        index += 1;
        break;
      case "--output-dir":
        artifactDir = resolveArtifactDir(rootDir, requireValue(argv, index));
        index += 1;
        break;
      case "--server-name":
        serverName = requireValue(argv, index);
        index += 1;
        break;
      case "--help":
        console.log(usage());
        return null;
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }

  return {
    rootDir,
    artifactDir,
    configPath: resolve(configPath || defaultVerifyConfigPath(artifactDir, process.env.HOME)),
    serverName,
    bridgeScript: resolveBridgeScript(rootDir),
    tokenEnvPath: tokenEnvPathFor(activeWorkspace),
    runtimeReadyUrl: activeWorkspace.runtimeReadyUrl,
  };
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const [command, ...rest] = argv;
  try {
    if (command === "write") {
      const options = parseWriteArgs(rest);
      if (!options) return 0;
      return await runWriteFlow(options);
    }
    if (command === "verify") {
      const options = parseVerifyArgs(rest);
      if (!options) return 0;
      return await runVerifyFlow(options);
    }
    if (command === "bridge") {
      const options = parseBridgeArgs(rest);
      if (!options) return 0;
      return await runBridgeFlow(options);
    }
    console.error(usage());
    return 2;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
