#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { prettyJson } from "@datacore/workspace-tooling/json";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  BACKUP_MANIFEST_NAME,
  buildBackupManifest,
  collectBackupPaths,
} from "./local-backup-paths";

import { readRestoreEnv } from "./restore-datacore-local";
import { runCompose as compose } from "./local-compose-command";
import { defaultRunner, requireCommand, runCommand as run, type CommandRunner } from "./local-process";

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatBackupTimestamp(date: Date): string {
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    "-",
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join("");
}

export function defaultBackupArchivePath(bundleDir: string, date: Date): string {
  return join(bundleDir, "backups", `datacore-local-backup-${formatBackupTimestamp(date)}.tar.gz`);
}

export function backupLocalEdition(
  bundleDir: string,
  archivePath: string | undefined,
  runner: CommandRunner = defaultRunner,
  date: Date = new Date(),
): string {
  requireCommand("docker", runner);
  requireCommand("tar", runner);
  const env = readRestoreEnv(bundleDir);

  const backupDir = join(bundleDir, "backups");
  const resolvedArchivePath = archivePath || defaultBackupArchivePath(bundleDir, date);
  mkdirSync(backupDir, { recursive: true });

  compose(bundleDir, ["-f", "docker-compose.yml", "stop", "runtime", "coordinator", "gateway", "provider", "postgres"], runner);

  const paths = collectBackupPaths(bundleDir, env.DATACORE_HOME);
  const manifest = buildBackupManifest(env.DATACORE_HOME, paths, date);
  const manifestPath = join(env.DATACORE_HOME, BACKUP_MANIFEST_NAME);
  writeFileSync(manifestPath, `${prettyJson(manifest)}\n`, "utf8");
  const tarPaths = [...paths, BACKUP_MANIFEST_NAME];
  run("tar", ["-C", env.DATACORE_HOME, "-czf", resolvedArchivePath, ...tarPaths], runner);
  rmSync(manifestPath, { force: true });

  console.log(`Backup written to ${resolvedArchivePath}`);
  return resolvedArchivePath;
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const bundleDir = process.env.DATACORE_LOCAL_BUNDLE_DIR || join(import.meta.dir, "..");
  try {
    backupLocalEdition(bundleDir, argv[0]);
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
