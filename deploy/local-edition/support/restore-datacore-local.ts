#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { parseShellEnvFile } from "@datacore/workspace-tooling/env-file";

import {
  type BackupManifest,
  readBackupManifestFromArchive,
  verifyArchiveListsManifestPaths,
} from "./local-backup-paths";
import { stopDashboard } from "./stop-dashboard";
import { stopHostWorkerBridge } from "./stop-host-worker-bridge";
import { runCompose as compose } from "./local-compose-command";
import { defaultRunner, requireCommand, runCommand as run, type CommandRunner } from "./local-process";
interface RestoreLocalEditionDeps {
  readonly stopDashboard?: (bundleDir: string) => Promise<string>;
  readonly stopHostWorkerBridge?: (bundleDir: string) => Promise<string>;
  readonly readBackupManifest?: (archivePath: string) => BackupManifest;
  readonly verifyArchivePaths?: (archivePath: string, manifest: BackupManifest) => void;
}

export interface RestoreEnv {
  readonly DATACORE_HOME: string;
}

export function readRestoreEnv(bundleDir: string): RestoreEnv {
  const envPath = join(bundleDir, ".env");
  if (!existsSync(envPath)) throw new Error(`Missing ${envPath}. Run ./install-datacore-local.sh first.`);
  const datacoreHome = parseShellEnvFile(envPath).DATACORE_HOME?.trim();
  if (!datacoreHome) throw new Error("Missing DATACORE_HOME in bundle .env.");
  return { DATACORE_HOME: datacoreHome };
}

async function stopHelper(stop: () => Promise<string>, failureMessage: string): Promise<boolean> {
  try {
    await stop();
    return true;
  } catch {
    console.error(failureMessage);
    return false;
  }
}

export async function restoreLocalEdition(
  bundleDir: string,
  archivePath: string,
  runner: CommandRunner = defaultRunner,
  deps: RestoreLocalEditionDeps = {},
): Promise<void> {
  const stopDashboardDirect = deps.stopDashboard ?? ((dir) => stopDashboard(dir));
  const stopHostBridge = deps.stopHostWorkerBridge ?? ((dir) => stopHostWorkerBridge(dir));
  const readBackupManifest = deps.readBackupManifest ?? readBackupManifestFromArchive;
  const verifyArchivePaths = deps.verifyArchivePaths ?? verifyArchiveListsManifestPaths;
  requireCommand("docker", runner);
  requireCommand("tar", runner);
  if (!existsSync(archivePath)) throw new Error(`Backup archive not found: ${archivePath}`);

  const env = readRestoreEnv(bundleDir);
  mkdirSync(env.DATACORE_HOME, { recursive: true });

  let helperStopFailed = false;
  if (!await stopHelper(() => stopDashboardDirect(bundleDir), "Dashboard shutdown failed.")) helperStopFailed = true;
  if (!await stopHelper(() => stopHostBridge(bundleDir), "Host worker bridge shutdown failed.")) helperStopFailed = true;

  compose(bundleDir, ["-f", "docker-compose.yml", "stop", "runtime", "coordinator", "gateway", "provider", "postgres"], runner);

  if (helperStopFailed) {
    throw new Error("Restore aborted: one or more host-managed helpers failed to stop; data was not replaced.");
  }

  const manifest = readBackupManifest(archivePath);
  verifyArchivePaths(archivePath, manifest);

  for (const relativePath of manifest.paths) {
    rmSync(join(env.DATACORE_HOME, relativePath), { force: true, recursive: true });
  }
  run("tar", ["-C", env.DATACORE_HOME, "-xzf", archivePath], runner);
  rmSync(join(env.DATACORE_HOME, ".datacore-backup-manifest.json"), { force: true });

  console.log("Backup restored. Run ./start-datacore-local.sh next.");
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  if (argv.length !== 1) {
    console.error("Usage: ./restore-datacore-local.sh <backup-archive.tar.gz>");
    return 1;
  }
  const bundleDir = process.env.DATACORE_LOCAL_BUNDLE_DIR || join(import.meta.dir, "..");
  try {
    await restoreLocalEdition(bundleDir, argv[0]);
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
