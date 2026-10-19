import { arrayOrEmpty, jsonObjectOrEmpty, type JsonObject } from "../../json.ts";

export function rollbackMarkdown(manifest: JsonObject): string {
  const repos = jsonObjectOrEmpty(manifest.repos);
  const clientConfigs = arrayOrEmpty(manifest.client_configs);
  const repointBackup = jsonObjectOrEmpty(manifest.repoint_backup);
  const lines = [
    "# DCP-READY1-1 Rollback Snapshot",
    "",
    `Created: ${manifest.created_at}`,
    "",
    "## Live/Fallback Source",
    "",
  ];
  for (const [name, metadata] of Object.entries(repos)) {
    const repo = jsonObjectOrEmpty(metadata);
    lines.push(`- \`${name}\`: \`${repo.path}\` exists=\`${repo.exists}\` head=\`${repo.head_short}\` dirty=\`${repo.dirty}\``);
  }
  lines.push("", "## Raw Config Backups", "", "Raw backups are local rollback material under `raw/` and may contain secrets. Do not commit or share them.", "");
  for (const config of clientConfigs) {
    const entry = jsonObjectOrEmpty(config);
    if (entry.exists) lines.push(`- \`${entry.label}\`: \`${entry.backup_path}\` sha256=\`${entry.sha256}\``);
    else lines.push(`- \`${entry.label}\`: missing at \`${entry.source_path}\``);
  }
  lines.push("", "## Endpoint Summary", "", "Current MCP URLs captured from live client configs:", "");
  for (const url of arrayOrEmpty(manifest.current_mcp_urls)) lines.push(`- \`${url}\``);
  lines.push(
    "",
    `Previous repoint backup root: \`${repointBackup.backup_root ?? ""}\``,
    `Runtime URL recorded by previous repoint helper: \`${repointBackup.runtime_url_recorded_by_helper ?? ""}\``,
    "Previous backup MCP URLs:",
    "",
  );
  for (const url of arrayOrEmpty(repointBackup.backup_mcp_urls)) lines.push(`- \`${url}\``);
  lines.push(
    "",
    "## Rollback Use",
    "",
    "1. Keep this directory intact until post-cutover observation closes.",
    "2. If rollback is required, restore the relevant raw config backup to its `source_path`.",
    "3. Re-run the cutover audit bundle against the restored endpoint/command.",
    "4. Do not disable or delete the old fallback source until the readiness gate says ready.",
    "",
    "This snapshot did not stop, start, repoint, or disable any service.",
  );
  return `${lines.join("\n")}\n`;
}
