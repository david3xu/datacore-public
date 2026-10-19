import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";

import { parseShellEnvFile } from "@datacore/workspace-tooling/env-file";

import { AZURE_CLI_ENV_RELATIVE, buildBundlePath } from "./local-bundle-paths";

export const BACKUP_MANIFEST_NAME = ".datacore-backup-manifest.json";

export interface BackupManifest {
  readonly version: 1;
  readonly created_at: string;
  readonly datacore_home: string;
  readonly paths: readonly string[];
}

function addIfExists(datacoreHome: string, relativePath: string, out: string[]): void {
  const abs = join(datacoreHome, relativePath);
  if (existsSync(abs)) out.push(relativePath);
}

function addConfiguredPath(datacoreHome: string, configured: string | undefined, out: string[]): void {
  const trimmed = configured?.trim();
  if (!trimmed) return;
  const rel = isAbsolute(trimmed) ? relative(datacoreHome, trimmed) : trimmed;
  if (!rel || rel.startsWith("..")) return;
  addIfExists(datacoreHome, rel, out);
}

export function collectBackupPaths(bundleDir: string, datacoreHome: string): string[] {
  const paths: string[] = [];
  for (const entry of [
    "runtime",
    "postgres",
    "host-worker-bridge",
    "cost-middleware",
    "logs",
    "llm-usage.jsonl",
  ]) {
    addIfExists(datacoreHome, entry, paths);
  }

  const azureCliEnvPath = buildBundlePath(bundleDir, AZURE_CLI_ENV_RELATIVE);
  if (existsSync(azureCliEnvPath)) {
    const azureEnv = parseShellEnvFile(azureCliEnvPath);
    addConfiguredPath(datacoreHome, azureEnv.DATACORE_AUTO_HANDOFF_STATE_PATH, paths);
    addConfiguredPath(datacoreHome, azureEnv.DATACORE_AUTO_HANDOFF_OUTPUT_DIR, paths);
    addConfiguredPath(datacoreHome, azureEnv.DATACORE_COST_MIDDLEWARE_USAGE_LOG_PATH, paths);
    addConfiguredPath(datacoreHome, azureEnv.DATACORE_HANDOFF_INPUT_DIR, paths);
  }

  return [...new Set(paths)].sort();
}

export function buildBackupManifest(
  datacoreHome: string,
  paths: readonly string[],
  createdAt: Date = new Date(),
): BackupManifest {
  return {
    version: 1,
    created_at: createdAt.toISOString(),
    datacore_home: datacoreHome,
    paths,
  };
}

export function readBackupManifestFromArchive(archivePath: string): BackupManifest {
  const result = Bun.spawnSync({
    cmd: ["tar", "-xOf", archivePath, BACKUP_MANIFEST_NAME],
    stdout: "pipe",
    stderr: "pipe",
  });
  if (result.exitCode !== 0) {
    throw new Error(`Backup archive is missing ${BACKUP_MANIFEST_NAME}. Re-run backup with a current Local Edition build.`);
  }
  const parsed = JSON.parse(result.stdout.toString("utf8")) as BackupManifest;
  if (parsed.version !== 1 || !Array.isArray(parsed.paths)) {
    throw new Error("Backup manifest is malformed.");
  }
  return parsed;
}

export function verifyArchiveListsManifestPaths(archivePath: string, manifest: BackupManifest): void {
  const listing = Bun.spawnSync({
    cmd: ["tar", "-tzf", archivePath],
    stdout: "pipe",
    stderr: "pipe",
  });
  if (listing.exitCode !== 0) {
    throw new Error("Failed to inspect backup archive contents.");
  }
  const members = new Set(
    listing.stdout
      .toString("utf8")
      .split("\n")
      .map((line) => line.replace(/\/$/, ""))
      .filter(Boolean),
  );
  const missing = manifest.paths.filter((path) => !members.has(path));
  if (missing.length > 0) {
    throw new Error(`Backup archive is missing manifest path(s): ${missing.join(", ")}`);
  }
  if (!members.has(BACKUP_MANIFEST_NAME)) {
    throw new Error(`Backup archive is missing ${BACKUP_MANIFEST_NAME}.`);
  }
}

export function readManifestFile(path: string): BackupManifest {
  return JSON.parse(readFileSync(path, "utf8")) as BackupManifest;
}
