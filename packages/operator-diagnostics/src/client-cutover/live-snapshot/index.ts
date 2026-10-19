#!/usr/bin/env bun
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { parseOptionValues } from "../../cli-args.ts";
import { writeJson, type JsonObject } from "../../json.ts";
import { DEFAULT_PLATFORM_ROOT, DEFAULT_WORKSPACE_ROOT } from "../../paths.ts";
import { timestamp, utcNow } from "../../time.ts";

import { loadRepointBackupMetadata } from "./backups";
import { CLIENT_CONFIGS, copyConfig } from "./configs";
import { collectUrls, isMcpOrLoopbackUrl, redact } from "./redaction";
import { rollbackMarkdown } from "./report";
import { collectGitMetadata } from "../git-metadata.ts";

export interface SnapshotOptions {
  readonly workspaceRoot: string;
  readonly platformRoot: string;
  readonly outRoot: string;
  readonly now?: Date;
}

export function createLiveSnapshot(options: SnapshotOptions): { snapshotDir: string; manifestPath: string; rollbackPath: string; manifest: JsonObject } {
  const snapshotDir = join(options.outRoot, timestamp(options.now));
  const rawDir = join(snapshotDir, "raw");
  mkdirSync(rawDir, { recursive: true });
  chmodSync(snapshotDir, 0o700);
  chmodSync(rawDir, 0o700);

  const repos = {
    fallback_live_datacore: collectGitMetadata(join(options.workspaceRoot, "datacore")),
    named_datacore_live: collectGitMetadata(join(options.workspaceRoot, "datacore-live")),
    candidate_platform: collectGitMetadata(options.platformRoot),
    split_runtime: collectGitMetadata(join(options.workspaceRoot, "datacore-runtime")),
    split_coordinator: collectGitMetadata(join(options.workspaceRoot, "datacore-coordinator")),
    split_gateway: collectGitMetadata(join(options.workspaceRoot, "datacore-gateway")),
  };
  const clientConfigs = CLIENT_CONFIGS.map(([label, path]) => copyConfig(label, path, rawDir));
  const currentMcpUrlSet = new Set<string>();
  for (const config of clientConfigs) {
    for (const url of collectUrls(config.datacore_entries)) {
      if (isMcpOrLoopbackUrl(url)) currentMcpUrlSet.add(url);
    }
  }
  const currentMcpUrls = [...currentMcpUrlSet].sort();
  const manifest: JsonObject = {
    created_at: utcNow(),
    task_id: "DCP-READY1-1",
    purpose: "Rollback snapshot before datacore-live fallback disablement",
    non_mutating: true,
    raw_backup_warning: "raw/ may contain secrets; keep local and do not commit",
    snapshot_dir: snapshotDir,
    repos,
    current_mcp_urls: currentMcpUrls,
    repoint_backup: loadRepointBackupMetadata(options.platformRoot),
    client_configs: clientConfigs,
  };
  const manifestPath = join(snapshotDir, "manifest.json");
  const rollbackPath = join(snapshotDir, "ROLLBACK.md");
  writeJson(manifestPath, manifest);
  writeFileSync(rollbackPath, rollbackMarkdown(manifest), "utf8");
  writeFileSync(join(options.outRoot, "LATEST"), `${snapshotDir}\n`, "utf8");
  return { snapshotDir, manifestPath, rollbackPath, manifest };
}

export function parseLiveSnapshotOptions(argv: readonly string[]): SnapshotOptions {
  const values = parseOptionValues(argv);
  return {
    workspaceRoot: values["--workspace-root"] ?? DEFAULT_WORKSPACE_ROOT,
    platformRoot: values["--platform-root"] ?? DEFAULT_PLATFORM_ROOT,
    outRoot: values["--out-root"] ?? join(DEFAULT_PLATFORM_ROOT, ".tmp", "ready1-live-snapshot"),
  };
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const result = createLiveSnapshot(parseLiveSnapshotOptions(argv));
  console.log(`ready1-live-snapshot: wrote ${result.snapshotDir}`);
  console.log(` - ${result.manifestPath}`);
  console.log(` - ${result.rollbackPath}`);
  return 0;
}

if (import.meta.main) process.exit(main());
