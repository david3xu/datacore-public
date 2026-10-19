import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { basename, join } from "node:path";
import { isExecutable } from "@datacore/workspace-tooling/resolve-binary";
import { endpointRespondsOk } from "../../http/probes.ts";
import { readyUrlForBaseUrl, resolveRuntimeBaseUrlFromEnv } from "../../http/urls.ts";
import { compactRunId } from "../../time.ts";
import { createBridgeCommand, type BridgeRunOptions } from "./bridge-command";
import { loadRootEnvValues } from "../../local-entry/root-env";
import { ensureClaudeDesktopToken, loadClientTokens } from "./env";
import { expandHomePath as expandHome } from "@datacore/workspace-tooling/paths";
import { verifyClaudeDesktopConfig } from "./verify-config";
import { writeClaudeDesktopConfig } from "./write-config";

export interface WriteRunOptions {
  readonly rootDir: string;
  readonly artifactDir: string;
  readonly apply: boolean;
  readonly backupDir: string;
  readonly outputPath: string;
  readonly serverName: string;
  readonly bridgeScript: string;
  readonly tokenEnvPath: string;
}

export interface VerifyRunOptions {
  readonly rootDir: string;
  readonly artifactDir: string;
  readonly configPath: string;
  readonly serverName: string;
  readonly bridgeScript: string;
  readonly tokenEnvPath: string;
  readonly runtimeReadyUrl?: string;
}

function backupFileIfPresent(sourcePath: string, backupDir: string): string | null {
  if (!existsSync(sourcePath)) return null;
  mkdirSync(backupDir, { recursive: true });
  const backupPath = join(backupDir, `${basename(sourcePath)}.${compactRunId()}.bak`);
  copyFileSync(sourcePath, backupPath);
  return backupPath;
}

async function assertRuntimeReady(rootDir: string, explicitRuntimeReadyUrl?: string): Promise<string> {
  const envValues = loadRootEnvValues(rootDir);
  const runtimeReadyUrl = explicitRuntimeReadyUrl
    ?? readyUrlForBaseUrl(resolveRuntimeBaseUrlFromEnv(envValues));
  if (!(await endpointRespondsOk(runtimeReadyUrl, { timeoutMs: 5000 }))) {
    throw new Error(`Runtime ready check failed: ${runtimeReadyUrl}`);
  }
  return runtimeReadyUrl;
}

export async function runWriteFlow(options: WriteRunOptions): Promise<number> {
  loadClientTokens(options.tokenEnvPath);
  mkdirSync(options.artifactDir, { recursive: true });

  const backupPath = options.apply ? backupFileIfPresent(expandHome(options.outputPath), options.backupDir) : null;
  writeClaudeDesktopConfig({
    outputPath: options.outputPath,
    serverName: options.serverName,
    bridgeScript: options.bridgeScript,
    applyMode: options.apply,
  });

  console.log(`Claude Desktop Datacore config written to ${expandHome(options.outputPath)}`);
  if (backupPath) console.log(`Backup saved to ${backupPath}`);
  return 0;
}

export async function runVerifyFlow(options: VerifyRunOptions): Promise<number> {
  const tokens = loadClientTokens(options.tokenEnvPath);
  ensureClaudeDesktopToken(tokens, options.tokenEnvPath);
  verifyClaudeDesktopConfig({
    configPath: options.configPath,
    serverName: options.serverName,
    bridgeScript: options.bridgeScript,
  });

  const bridgePath = expandHome(options.bridgeScript);
  if (!isExecutable(bridgePath)) throw new Error(`Bridge script is missing or not executable: ${bridgePath}`);
  const runtimeReadyUrl = await assertRuntimeReady(options.rootDir, options.runtimeReadyUrl);

  console.log("Claude Desktop Datacore config is valid.");
  console.log(`Config path: ${expandHome(options.configPath)}`);
  console.log(`Runtime ready: ${runtimeReadyUrl}`);
  return 0;
}

export async function runBridgeFlow(options: BridgeRunOptions): Promise<number> {
  const bridgeCommand = createBridgeCommand(options);
  const proc = Bun.spawn({
    cmd: [...bridgeCommand.command],
    cwd: options.rootDir,
    env: options.env,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  return await proc.exited;
}
