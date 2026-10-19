#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { buildLocalHttpBaseUrl } from "./local-loopback";
import {
  loadLocalEditionEnv,
  parseShellEnvFile,
  requireAzureWorkerToken,
} from "./local-edition-env";

function memoryCaptureEnabled(value: string | undefined): boolean {
  return ["1", "true", "TRUE", "yes", "YES", "on", "ON"].includes(value ?? "");
}

function optionalWorkerToken(bundleDir: string, agentId: string | undefined, env: NodeJS.ProcessEnv): string {
  if (!agentId) return "";
  try {
    return requireAzureWorkerToken(bundleDir, agentId, env);
  } catch {
    return "";
  }
}

function readArgValue(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  if (index === -1) return undefined;
  const value = argv[index + 1];
  return value && !value.startsWith("--") ? value : undefined;
}

export function resolveCaptureRuntimeUrl(env: NodeJS.ProcessEnv): string {
  if (env.DATACORE_MEMORY_CAPTURE_RUNTIME_URL) return env.DATACORE_MEMORY_CAPTURE_RUNTIME_URL;
  if (env.DATACORE_HTTP_PORT) return buildLocalHttpBaseUrl(env.DATACORE_HTTP_PORT);
  if (env.DATACORE_RUNTIME_URL) return env.DATACORE_RUNTIME_URL;
  throw new Error("Missing DATACORE_HTTP_PORT or DATACORE_RUNTIME_URL for Datacore memory capture.");
}

export function resolveCaptureToken(
  bundleDir: string,
  captureSource: string,
  env: NodeJS.ProcessEnv,
  clientTokens: Readonly<Record<string, string>>,
): string {
  const claudeCodeAgentId = env.DATACORE_CLAUDE_CODE_AGENT_ID?.trim();
  const claudeDesktopAgentId = env.DATACORE_CLAUDE_DESKTOP_AGENT_ID?.trim();
  const preferredFrontDoorToken =
    claudeCodeAgentId && captureSource === claudeCodeAgentId
      ? clientTokens.CLAUDE_CODE_TOKEN || env.CLAUDE_CODE_TOKEN
      : claudeDesktopAgentId && captureSource === claudeDesktopAgentId
        ? clientTokens.CLAUDE_DESKTOP_TOKEN || env.CLAUDE_DESKTOP_TOKEN
        : undefined;

  return env.DATACORE_MEMORY_CAPTURE_TOKEN
    || preferredFrontDoorToken
    || optionalWorkerToken(bundleDir, env.DATACORE_AGENT_ID, env)
    || clientTokens.CLAUDE_CODE_TOKEN
    || clientTokens.CLAUDE_DESKTOP_TOKEN
    || env.DATACORE_RUNTIME_BEARER_TOKEN
    || env.CLAUDE_CODE_TOKEN
    || env.CLAUDE_DESKTOP_TOKEN
    || "";
}

function runCapture(helperPath: string, args: readonly string[], env: NodeJS.ProcessEnv): number {
  const proc = Bun.spawnSync({
    cmd: ["bun", helperPath, ...args],
    env,
    stdout: "inherit",
    stderr: "inherit",
  });
  return proc.exitCode ?? 1;
}

export function main(argv: readonly string[] = process.argv.slice(2), env = process.env): number {
  try {
    const bundleDir = env.DATACORE_LOCAL_BUNDLE_DIR ?? join(import.meta.dir, "..");
    env.DATACORE_LOCAL_BUNDLE_DIR = bundleDir;
    const memoryCaptureEnabledOverride = env.DATACORE_MEMORY_CAPTURE_ENABLED ?? "";

    loadLocalEditionEnv(bundleDir, env);
    if (memoryCaptureEnabledOverride) env.DATACORE_MEMORY_CAPTURE_ENABLED = memoryCaptureEnabledOverride;

    if (!memoryCaptureEnabled(env.DATACORE_MEMORY_CAPTURE_ENABLED)) {
      console.error("Datacore memory capture is disabled. Set DATACORE_MEMORY_CAPTURE_ENABLED=1 to enable it.");
      return 0;
    }

    const captureHelper = join(bundleDir, "support/capture-memory-observation.js");
    if (!existsSync(captureHelper)) {
      throw new Error(`Missing capture helper: ${captureHelper}`);
    }

    const clientTokensPath = join(bundleDir, "generated/client-tokens.env");
    const clientTokens = existsSync(clientTokensPath) ? parseShellEnvFile(clientTokensPath) : {};
    Object.assign(env, clientTokens);

    const captureSource =
      readArgValue(argv, "--source")
      ?? env.DATACORE_MEMORY_CAPTURE_SOURCE
      ?? env.DATACORE_AGENT_ID
      ?? "local-edition";
    const captureToken = resolveCaptureToken(bundleDir, captureSource, env, clientTokens);

    if (!captureToken) {
      throw new Error("Missing Datacore memory capture token. Run install-datacore-local.sh or set DATACORE_MEMORY_CAPTURE_TOKEN.");
    }

    const runtimeUrl = resolveCaptureRuntimeUrl(env);
    const originClient = env.DATACORE_MEMORY_ORIGIN_CLIENT ?? "local-edition";
    const project = (env.DATACORE_MEMORY_CAPTURE_PROJECT ?? "").trim();
    if (!project) {
      throw new Error("No memory capture project configured. Set DATACORE_MEMORY_CAPTURE_PROJECT.");
    }
    const redactionState = env.DATACORE_MEMORY_REDACTION_STATE ?? "no_sensitive_content";

    const captureArgs = [
      "--runtime-url",
      runtimeUrl,
      "--token",
      captureToken,
      "--source",
      captureSource,
      "--origin-client",
      originClient,
      "--project",
      project,
      "--redaction-state",
      redactionState,
      ...argv,
    ];
    if (env.DATACORE_SESSION_ID) {
      captureArgs.unshift("--origin-session-id", env.DATACORE_SESSION_ID);
    }

    return runCapture(captureHelper, captureArgs, env);
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(main());
