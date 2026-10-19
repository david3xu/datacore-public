#!/usr/bin/env bun
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { errorMessage } from "@datacore/workspace-tooling/error-message";

import {
  claudeCodeCutoverClientArguments,
  defaultBasicLocalEntryArtifactDir,
  defaultClaudeCodeRepointReportPath,
  defaultTokenEnvPath,
} from "./constants";
import { runInheritedCommand } from "../process.ts";
import { parseCliOptions } from "./arguments";
import { loadRootEnvValues } from "./root-env";
import { readFrontDoorCredentialValues } from "./discover-front-door-credentials";
import { resolveBasicLocalEntryEndpoints } from "./runtime-endpoints";
import { resolvePlatformRoot } from "../paths.ts";

interface ConnectClaudeCodeOptions {
  readonly rootDir: string;
  readonly artifactDir: string;
  readonly workspaceRoot: string;
  readonly apply: boolean;
  readonly backupDir: string;
}

interface ConnectClaudeCodeCliOptions {
  outputDir?: string;
  backupDir: string;
  apply: boolean;
  help: boolean;
}

function usage(): string {
  return [
    "Usage: connect-claude-code.ts run [options]",
    "Options:",
    "  --output-dir <path>",
    "  --backup-dir <path>",
    "  --dry-run",
    "  --help",
  ].join("\n");
}

function parseConnectClaudeCodeCliArgs(argv: readonly string[]): ConnectClaudeCodeCliOptions {
  const { values, flags } = parseCliOptions(argv, ["--output-dir", "--backup-dir"], ["--dry-run", "--help"]);
  return {
    outputDir: values["--output-dir"],
    backupDir: values["--backup-dir"] ?? "",
    apply: !flags.has("--dry-run"),
    help: flags.has("--help"),
  };
}

export function createConnectClaudeCodeCommand(options: ConnectClaudeCodeOptions, env: NodeJS.ProcessEnv = process.env): string[] {
  const tokenEnvPath = env.DATACORE_BASIC_LOCAL_ENTRY_TOKEN_ENV || defaultTokenEnvPath(options.artifactDir);
  const rootEnv = loadRootEnvValues(options.rootDir, env);
  const credentials = readFrontDoorCredentialValues("code", tokenEnvPath, rootEnv);
  if (!credentials.token) throw new Error(`${credentials.tokenEnvVar} is missing from ${tokenEnvPath}`);

  const endpoints = resolveBasicLocalEntryEndpoints(credentials.environment);
  const reportPath = defaultClaudeCodeRepointReportPath(options.artifactDir);
  const command = [
    "bash",
    join(options.rootDir, "scripts", "basic-local-entry", "repoint-runtime-mcp-clients.sh"),
    ...claudeCodeCutoverClientArguments(),
    "--runtime-url",
    endpoints.runtimeMcpUrl,
    "--token",
    credentials.token,
    "--workspace-root",
    options.workspaceRoot,
    "--claude-project-path",
    options.workspaceRoot,
    "--output",
    reportPath,
  ];

  if (options.apply) command.push("--apply");
  if (options.backupDir) command.push("--backup-dir", options.backupDir);
  return command;
}

export async function runConnectClaudeCode(options: ConnectClaudeCodeOptions): Promise<number> {
  mkdirSync(options.artifactDir, { recursive: true });
  const command = createConnectClaudeCodeCommand(options);
  const reportPath = defaultClaudeCodeRepointReportPath(options.artifactDir);
  const exitCode = await runInheritedCommand(command, { cwd: options.rootDir });
  if (exitCode === 0) console.log(`Claude Code Datacore config report written to ${reportPath}`);
  return exitCode;
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const [command, ...rest] = argv;
  try {
    if (command !== "run") {
      console.error(usage());
      return 2;
    }

    const parsed = parseConnectClaudeCodeCliArgs(rest);
    if (parsed.help) {
      console.log(usage());
      return 0;
    }

    const rootDir = resolvePlatformRoot(import.meta.dir);
    const artifactDir = parsed.outputDir ? resolve(parsed.outputDir) : defaultBasicLocalEntryArtifactDir(rootDir);
    return await runConnectClaudeCode({
      rootDir,
      artifactDir,
      workspaceRoot: resolve(rootDir, ".."),
      apply: parsed.apply,
      backupDir: parsed.backupDir,
    });
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
