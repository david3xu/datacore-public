#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { writeLaunchAgentPlist } from "./config-files";
import { defaultRunner, type CommandRunner } from "./local-process";
import {
  captureCommand,
  loadLocalEditionEnv,
  requireCommand,
  runCommand,
} from "./local-edition-env";

export function installMacosLoginAgent(
  bundleDir: string,
  env: NodeJS.ProcessEnv,
  runner: CommandRunner = defaultRunner,
): string {
  requireCommand("launchctl", runner);
  requireCommand("id", runner);

  const agentLabel = "com.datacore.local-edition";
  const launchAgentsDir = join(env.HOME ?? "", "Library", "LaunchAgents");
  const plistPath = join(launchAgentsDir, `${agentLabel}.plist`);
  const launcherPath = join(bundleDir, "support", "launchd", "start-datacore-local-login.sh");

  loadLocalEditionEnv(bundleDir, env);
  const datacoreHome = env.DATACORE_HOME?.trim();
  if (!datacoreHome) throw new Error("Missing DATACORE_HOME in bundle .env.");

  mkdirSync(launchAgentsDir, { recursive: true });
  mkdirSync(join(datacoreHome, "launchd"), { recursive: true });

  const stdoutPath = join(datacoreHome, "launchd", `${agentLabel}.out.log`);
  const stderrPath = join(datacoreHome, "launchd", `${agentLabel}.err.log`);
  writeLaunchAgentPlist({
    plistPath,
    label: agentLabel,
    launcherPath,
    stdoutPath,
    stderrPath,
  });

  const uid = captureCommand("id", ["-u"], runner).trim();
  runner("launchctl", ["bootout", `gui/${uid}`, plistPath], { capture: true });
  runCommand("launchctl", ["bootstrap", `gui/${uid}`, plistPath], runner);
  runCommand("launchctl", ["kickstart", "-k", `gui/${uid}/${agentLabel}`], runner);

  console.log(`Installed macOS login agent at ${plistPath}`);
  return plistPath;
}

export async function main(): Promise<number> {
  const bundleDir = process.env.DATACORE_LOCAL_BUNDLE_DIR || join(import.meta.dir, "..");
  try {
    installMacosLoginAgent(bundleDir, process.env);
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
