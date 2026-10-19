#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { buildLocalReadyUrl } from "./local-loopback";
import { readInstallEnv } from "./install-env";
import { runCompose as compose } from "./local-compose-command";
import { defaultRunner, requireCommand, runCommand as run, type CommandRunner } from "./local-process";
import { startCostMiddleware } from "./start-cost-middleware";
import { startDashboard } from "./start-dashboard";
import { startHostWorkerBridge } from "./start-host-worker-bridge";

interface StartLocalEditionDeps {
  readonly startHostWorkerBridge?: (bundleDir: string, runner: CommandRunner) => void;
  readonly startCostMiddleware?: (bundleDir: string, runner: CommandRunner) => Promise<string>;
  readonly startDashboard?: (bundleDir: string, runner: CommandRunner) => Promise<string>;
}

function waitForHttp(url: string, label: string, runner: CommandRunner): void {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (runner("curl", ["-fsS", url], { capture: true }).status === 0) return;
    run("sleep", ["2"], runner);
  }
  throw new Error(`Timed out waiting for ${label} at ${url}`);
}

function requireGeneratedServiceConfig(bundleDir: string): void {
  if (!existsSync(join(bundleDir, "generated/coordinator.env")) || !existsSync(join(bundleDir, "generated/gateway.env"))) {
    throw new Error("Missing generated service config. Run ./install-datacore-local.sh first.");
  }
}

export async function startLocalEdition(
  bundleDir: string,
  runner: CommandRunner = defaultRunner,
  deps: StartLocalEditionDeps = {},
): Promise<void> {
  const startHost = deps.startHostWorkerBridge ?? ((dir, commandRunner) => startHostWorkerBridge(dir, { runner: commandRunner }));
  const startCost = deps.startCostMiddleware ?? ((dir, commandRunner) => startCostMiddleware(dir, { runner: commandRunner }));
  const startDashboardDirect = deps.startDashboard ?? ((dir, commandRunner) => startDashboard(dir, { runner: commandRunner }));
  for (const command of ["docker", "curl"]) requireCommand(command, runner);
  if (!existsSync(join(bundleDir, ".env"))) {
    throw new Error(`Missing ${join(bundleDir, ".env")}. Run ./install-datacore-local.sh first.`);
  }
  const env = readInstallEnv(bundleDir);
  requireGeneratedServiceConfig(bundleDir);

  compose(bundleDir, ["-f", "docker-compose.yml", "up", "-d"], runner);
  waitForHttp(buildLocalReadyUrl(env.DATACORE_HTTP_PORT), "Runtime readiness", runner);
  startHost(bundleDir, runner);
  waitForHttp(buildLocalReadyUrl(env.COORDINATOR_HTTP_PORT), "Coordinator readiness", runner);
  waitForHttp(buildLocalReadyUrl(env.GATEWAY_HTTP_PORT), "Gateway readiness", runner);

  try {
    console.log(await startCost(bundleDir, runner));
  } catch (e) {
    // Cost middleware is opt-in observability + cost optimization;
    // a failure to start it must not block bringing the rest of the
    // stack up. Surface the reason but continue.
    console.error("Cost middleware did not start; Local Edition is otherwise running.");
    console.error(errorMessage(e));
  }

  try {
    await startDashboardDirect(bundleDir, runner);
  } catch {
    console.error("Dashboard did not start; Local Edition is otherwise running.");
  }
  console.log("Datacore Local Edition is running.");
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  if (argv.length > 0) {
    console.error("Usage: start-datacore-local.ts");
    return 2;
  }
  const bundleDir = process.env.DATACORE_LOCAL_BUNDLE_DIR || join(import.meta.dir, "..");
  try {
    await startLocalEdition(bundleDir);
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
