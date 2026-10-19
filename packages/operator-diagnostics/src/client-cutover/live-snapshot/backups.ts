import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { JsonObject } from "../../json.ts";
import { readJsonObject } from "../../json.ts";
import { walkFiles } from "../../files.ts";
import { stringOrEmpty } from "../../strings.ts";

import { fileMetadata } from "./file-metadata";
import { URL_RE, isMcpOrLoopbackUrl, redact } from "./redaction";

export function loadRepointBackupMetadata(platformRoot: string): JsonObject {
  const summaryPath = join(platformRoot, "services", "runtime", ".tmp", "repoint-runtime-mcp-clients.live.json");
  if (!existsSync(summaryPath)) return { exists: false, summary_path: summaryPath };
  const payload = readJsonObject(summaryPath);
  if (!payload) return { exists: true, summary_path: summaryPath, parse_error: "failed to parse JSON object" };
  const backupRoot = stringOrEmpty(payload.backupRoot);
  const backupUrls = new Set<string>();
  const backupFiles: JsonObject[] = [];
  if (backupRoot && existsSync(backupRoot)) {
    for (const filePath of walkFiles(backupRoot).sort()) {
      const text = readFileSync(filePath, "utf8");
      for (const url of text.match(URL_RE) ?? []) {
        if (isMcpOrLoopbackUrl(url)) backupUrls.add(url);
      }
      backupFiles.push({ path: filePath, ...fileMetadata(filePath) });
    }
  }
  return {
    exists: true,
    summary_path: summaryPath,
    generated_at: payload.generatedAt,
    apply: payload.apply,
    server_name: payload.serverName,
    runtime_url_recorded_by_helper: payload.runtimeUrl,
    backup_root: backupRoot,
    backup_root_exists: Boolean(backupRoot && existsSync(backupRoot)),
    backup_mcp_urls: [...backupUrls].sort(),
    backup_files: backupFiles,
    results: redact(payload.results ?? []),
  };
}
