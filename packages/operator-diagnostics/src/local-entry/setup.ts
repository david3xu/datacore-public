#!/usr/bin/env bun
import { join, resolve } from "node:path";
import { mkdirSync } from "node:fs";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import {
  bootstrapPlatformScriptPath,
  claudeDesktopConfigVerifyScriptDisplayPath,
  claudeDesktopConfigWriteScriptDisplayPath,
  claudeDesktopConfigWriteScriptPath,
  connectClaudeCodeScriptDisplayPath,
  DEFAULT_CODE_AGENT_ID,
  DEFAULT_DESKTOP_AGENT_ID,
  formatShellScriptCommand,
  frontDoorProofScriptDisplayPath,
  basicLocalEntryStatusScriptDisplayPath,
  defaultBasicLocalEntryArtifactDir,
  defaultGeneratedClaudeDesktopConfigPath,
} from "./constants";
import { discoverActiveWorkspaces } from "./active-workspace";
import { selectActiveWorkspace } from "./active-workspace-selection.ts";
import { runInheritedCommand } from "../process.ts";
import { loadRootEnvValues } from "./root-env";
import { type BasicLocalEntryEndpoints, resolveBasicLocalEntryEndpoints } from "./runtime-endpoints";
import { parseCliOptions } from "./arguments";
import { resolvePlatformRoot } from "../paths.ts";
import { waitForEndpointOk } from "../http/probes.ts";
import { buildDockerComposeArgs, dockerComposePluginAvailable } from "../docker-compose.ts";
import { writeFrontDoorCredentialEnv } from "./setup-credentials.ts";

interface SetupRunOptions {
  readonly rootDir: string;
  readonly artifactDir: string;
  readonly artifactDirExplicit?: boolean;
  readonly desktopAgentId: string;
  readonly codeAgentId: string;
  readonly skipBootstrap: boolean;
  readonly skipDesktopConfig: boolean;
}

interface SetupCliOptions {
  outputDir?: string;
  desktopAgentId: string;
  codeAgentId: string;
  skipBootstrap: boolean;
  skipDesktopConfig: boolean;
  help: boolean;
}

function usage(): string {
  return [
    "Usage: setup.ts run [options]",
    "Options:",
    "  --output-dir <path>",
    "  --desktop-agent-id <agent-id>",
    "  --code-agent-id <agent-id>",
    "  --skip-bootstrap",
    "  --skip-desktop-config",
    "  --help",
  ].join("\n");
}

function parseSetupCliArgs(argv: readonly string[]): SetupCliOptions {
  const { values, flags } = parseCliOptions(
    argv,
    ["--output-dir", "--desktop-agent-id", "--code-agent-id"],
    ["--skip-bootstrap", "--skip-desktop-config", "--help"],
  );
  return {
    outputDir: values["--output-dir"],
    desktopAgentId: values["--desktop-agent-id"] ?? DEFAULT_DESKTOP_AGENT_ID,
    codeAgentId: values["--code-agent-id"] ?? DEFAULT_CODE_AGENT_ID,
    skipBootstrap: flags.has("--skip-bootstrap"),
    skipDesktopConfig: flags.has("--skip-desktop-config"),
    help: flags.has("--help"),
  };
}

function createComposeBaseCommand(rootDir: string, projectNameOverride?: string | null): readonly string[] {
  const envProject = process.env.DATACORE_PLATFORM_COMPOSE_PROJECT?.trim();
  const projectName = projectNameOverride || envProject;
  if (!projectName) throw new Error("DATACORE_PLATFORM_COMPOSE_PROJECT must be set explicitly (or pass a projectNameOverride).");
  return buildDockerComposeArgs(
    rootDir,
    projectName,
    (command) => Bun.which(command) !== null,
    dockerComposePluginAvailable(rootDir),
    [],
  );
}

export function createSetupReadyMessage(runtimeUrl: string, tokenEnvPath: string, artifactDir: string): string {
  return [
    "Basic local-entry setup is ready.",
    "",
    "Runtime MCP:",
    `  ${runtimeUrl}`,
    "",
    "Artifacts:",
    `  ${tokenEnvPath}`,
    `  ${defaultGeneratedClaudeDesktopConfigPath(artifactDir)}`,
    "",
    "Next steps:",
    `  ${formatShellScriptCommand(claudeDesktopConfigVerifyScriptDisplayPath(), ["--output-dir", artifactDir])}`,
    `  ${formatShellScriptCommand(claudeDesktopConfigWriteScriptDisplayPath(), ["--apply", "--output-dir", artifactDir])}`,
    `  ${formatShellScriptCommand(connectClaudeCodeScriptDisplayPath(), ["--output-dir", artifactDir])}`,
    `  ${formatShellScriptCommand(basicLocalEntryStatusScriptDisplayPath())}`,
    `  ${formatShellScriptCommand(frontDoorProofScriptDisplayPath())}`,
  ].join("\n");
}

export async function runBasicLocalEntrySetup(options: SetupRunOptions): Promise<number> {
  if (!Bun.which("docker")) throw new Error("Required command not found: docker");

  if (!options.skipBootstrap) {
    const bootstrapExit = await runInheritedCommand(["bash", bootstrapPlatformScriptPath(options.rootDir)], { cwd: options.rootDir });
    if (bootstrapExit !== 0) return bootstrapExit;
  }

  let artifactDir = options.artifactDir;
  let composeProjectName: string | null | undefined;
  let endpoints: BasicLocalEntryEndpoints;
  if (options.skipBootstrap) {
    const activeWorkspace = selectActiveWorkspace(discoverActiveWorkspaces());
    composeProjectName = activeWorkspace.composeProject ?? activeWorkspace.selectedWorkspace;
    if (!options.artifactDirExplicit) artifactDir = activeWorkspace.generatedDir;
    endpoints = {
      runtimeBaseUrl: activeWorkspace.runtimeBaseUrl,
      runtimeMcpUrl: activeWorkspace.runtimeMcpUrl,
      runtimeReadyUrl: activeWorkspace.runtimeReadyUrl,
      coordinatorBaseUrl: "",
      coordinatorReadyUrl: "",
      gatewayBaseUrl: "",
      gatewayReadyUrl: "",
    };
  } else {
    const envValues = loadRootEnvValues(options.rootDir);
    endpoints = resolveBasicLocalEntryEndpoints(envValues);
  }
  await waitForEndpointOk(endpoints.runtimeReadyUrl, { attempts: 30, intervalMs: 2000, timeoutMs: 5000 });

  mkdirSync(artifactDir, { recursive: true });

  const composeBaseCommand = createComposeBaseCommand(options.rootDir, composeProjectName);
  const tokenEnvPath = await writeFrontDoorCredentialEnv({
    artifactDir,
    codeAgentId: options.codeAgentId,
    composeBaseCommand,
    desktopAgentId: options.desktopAgentId,
    rootDir: options.rootDir,
  });

  if (!options.skipDesktopConfig) {
    const writeExit = await runInheritedCommand(
      ["bash", claudeDesktopConfigWriteScriptPath(options.rootDir), "--output-dir", artifactDir],
      {
        cwd: options.rootDir,
        env: { ...process.env, DATACORE_BASIC_LOCAL_ENTRY_TOKEN_ENV: tokenEnvPath },
      },
    );
    if (writeExit !== 0) return writeExit;
  }

  console.log(createSetupReadyMessage(endpoints.runtimeMcpUrl, tokenEnvPath, artifactDir));
  return 0;
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const [command, ...rest] = argv;
  try {
    if (command === "run") {
      const options = parseSetupCliArgs(rest);
      if (options.help) {
        console.log(usage());
        return 0;
      }
      const rootDir = resolvePlatformRoot(import.meta.dir);
      return await runBasicLocalEntrySetup({
        rootDir,
        artifactDir: resolve(options.outputDir || defaultBasicLocalEntryArtifactDir(rootDir)),
        artifactDirExplicit: Boolean(options.outputDir),
        desktopAgentId: options.desktopAgentId,
        codeAgentId: options.codeAgentId,
        skipBootstrap: options.skipBootstrap,
        skipDesktopConfig: options.skipDesktopConfig,
      });
    }
    console.error(usage());
    return 2;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
