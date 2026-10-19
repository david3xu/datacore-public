#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { parseShellEnvFile } from "@datacore/workspace-tooling/env-file";
import { probeReady } from "@datacore/workspace-tooling/http-readiness";

import { buildLocalReadyUrl } from "./local-loopback";
import { runCompose as compose } from "./local-compose-command";
import { defaultRunner, requireCommand, type CommandRunner } from "./local-process";

export interface LocalStatusEnv {
  readonly DATACORE_HTTP_PORT: string;
  readonly COORDINATOR_HTTP_PORT: string;
  readonly GATEWAY_HTTP_PORT: string;
}

function requireValue(values: Record<string, string>, key: keyof LocalStatusEnv): string {
  const value = values[key]?.trim();
  if (!value) throw new Error(`Missing ${key} in bundle .env.`);
  return value;
}

export function readLocalStatusEnv(bundleDir: string): LocalStatusEnv {
  const envPath = join(bundleDir, ".env");
  if (!existsSync(envPath)) throw new Error(`Missing ${envPath}. Run ./install-datacore-local.sh first.`);
  const values = parseShellEnvFile(envPath);
  return {
    DATACORE_HTTP_PORT: requireValue(values, "DATACORE_HTTP_PORT"),
    COORDINATOR_HTTP_PORT: requireValue(values, "COORDINATOR_HTTP_PORT"),
    GATEWAY_HTTP_PORT: requireValue(values, "GATEWAY_HTTP_PORT"),
  };
}

const STATUS_PROBE_CONNECT_TIMEOUT_SECONDS = 2;
const STATUS_PROBE_MAX_TIME_SECONDS = 5;

function checkReadiness(label: string, url: string, runner: CommandRunner): boolean {
  const ready = probeReady(url, runner, {
    connectTimeoutSeconds: STATUS_PROBE_CONNECT_TIMEOUT_SECONDS,
    maxTimeSeconds: STATUS_PROBE_MAX_TIME_SECONDS,
  });
  if (ready) {
    console.log(`${label} ready: ${url}`);
    return true;
  }
  console.error(`${label} not ready: ${url}`);
  return false;
}

function isExecutable(path: string): boolean {
  try {
    return statSync(path).isFile() && (statSync(path).mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

function checkMcpLauncher(bundleDir: string, runner: CommandRunner): boolean {
  const launcherPath = join(bundleDir, "support/claude-desktop-datacore-mcp.sh");
  if (!isExecutable(launcherPath)) {
    console.error(`Claude Desktop MCP launcher missing: ${launcherPath}`);
    return false;
  }

  const result = runner("bun", [
    join(bundleDir, "support/mcp-launcher-probe.js"),
    "--launcher",
    launcherPath,
    "--required",
    "auto-workflow",
  ]);
  return result.status === 0;
}

export function statusLocalEdition(bundleDir: string, runner: CommandRunner = defaultRunner): void {
  for (const command of ["docker", "bun", "curl"]) requireCommand(command, runner);
  const env = readLocalStatusEnv(bundleDir);

  compose(bundleDir, ["-f", "docker-compose.yml", "ps"], runner);

  let statusFailed = false;
  if (!checkReadiness("Runtime", buildLocalReadyUrl(env.DATACORE_HTTP_PORT), runner)) statusFailed = true;
  if (!checkReadiness("Coordinator", buildLocalReadyUrl(env.COORDINATOR_HTTP_PORT), runner)) statusFailed = true;
  if (!checkReadiness("Gateway", buildLocalReadyUrl(env.GATEWAY_HTTP_PORT), runner)) statusFailed = true;
  if (!checkMcpLauncher(bundleDir, runner)) statusFailed = true;

  if (statusFailed) throw new Error("Datacore Local Edition status checks failed.");
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  if (argv.length > 0) {
    console.error("Usage: status-datacore-local.ts");
    return 2;
  }
  const bundleDir = process.env.DATACORE_LOCAL_BUNDLE_DIR || join(import.meta.dir, "..");
  try {
    statusLocalEdition(bundleDir);
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
