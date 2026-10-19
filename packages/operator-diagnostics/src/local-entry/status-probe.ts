import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";

import { booleanArg } from "./arguments";
import {
  claudeDesktopConfigVerifyScriptPath,
  defaultClaudeDesktopConfigPath,
  defaultGeneratedClaudeDesktopConfigPath,
  defaultTokenEnvPath,
} from "./constants";
import { resolveBasicLocalEntryEndpoints } from "./runtime-endpoints";
import { writeStatusSummary } from "./status-summary";
import { runCapturedCommand, writeCombinedCommandOutput } from "../process.ts";
import type { StatusProbeOptions } from "./status-types";
import { buildActiveWorkspacesSummary } from "./active-workspace-status";
import { endpointRespondsOk } from "../http/probes.ts";

function runVerifyScript(rootDir: string, logPath: string, args: readonly string[], env: NodeJS.ProcessEnv): number {
  const proc = runCapturedCommand(["bash", claudeDesktopConfigVerifyScriptPath(rootDir), ...args], { cwd: rootDir, env });
  writeCombinedCommandOutput(logPath, proc);
  return proc.exitCode;
}

export async function probeBasicLocalEntryStatus(options: StatusProbeOptions): Promise<number> {
  const rootDir = resolve(options.rootDir);
  const artifactDir = resolve(options.artifactDir);
  const outputPath = resolve(options.outputPath);
  const env = options.env ?? process.env;

  mkdirSync(artifactDir, { recursive: true });

  const endpoints = resolveBasicLocalEntryEndpoints(env);
  const tokenEnv = env.DATACORE_BASIC_LOCAL_ENTRY_TOKEN_ENV || defaultTokenEnvPath(artifactDir);
  const generatedConfig = defaultGeneratedClaudeDesktopConfigPath(artifactDir);
  const generatedVerifyLog = join(artifactDir, "generated-config-verify.log");
  const liveVerifyLog = join(artifactDir, "live-config-verify.log");
  const liveConfig = defaultClaudeDesktopConfigPath(env.HOME);
  const liveConfigExists = existsSync(liveConfig);

  const [runtimeReady, coordinatorReady, gatewayReady] = await Promise.all([
    endpointRespondsOk(endpoints.runtimeReadyUrl, { timeoutMs: 5000 }),
    endpointRespondsOk(endpoints.coordinatorReadyUrl, { timeoutMs: 5000 }),
    endpointRespondsOk(endpoints.gatewayReadyUrl, { timeoutMs: 5000 }),
  ]);
  const activeWorkspaces = await buildActiveWorkspacesSummary(rootDir, env);

  const generatedVerifyExit = runVerifyScript(rootDir, generatedVerifyLog, ["--output-dir", artifactDir], env);
  let liveVerifyExit = 1;
  if (options.checkLiveConfig && liveConfigExists) {
    liveVerifyExit = runVerifyScript(rootDir, liveVerifyLog, ["--config-path", liveConfig], env);
  }

  return writeStatusSummary({
    outputPath,
    runtimeMcpUrl: endpoints.runtimeMcpUrl,
    runtimeReadyUrl: endpoints.runtimeReadyUrl,
    runtimeReady,
    coordinatorReadyUrl: endpoints.coordinatorReadyUrl,
    coordinatorReady,
    gatewayReadyUrl: endpoints.gatewayReadyUrl,
    gatewayReady,
    tokenEnv,
    generatedConfig,
    generatedVerifyExit,
    generatedVerifyLog,
    liveConfig,
    liveConfigExists,
    checkLiveConfig: options.checkLiveConfig,
    liveVerifyExit,
    liveVerifyLog,
    activeWorkspaces,
  });
}

export function probeOptionsFromValues(values: Record<string, string>): StatusProbeOptions {
  return {
    rootDir: values["--root-dir"],
    artifactDir: values["--output-dir"],
    outputPath: values["--output"],
    checkLiveConfig: booleanArg(values["--check-live-config"]),
  };
}
