import { chmodSync, copyFileSync, existsSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";

import { readJsonObject, type JsonObject } from "../../json.ts";
import { DEFAULT_WORKSPACE_ROOT } from "../../paths.ts";

import { fileMetadata } from "./file-metadata";
import { URL_RE, isDatacoreConfigUrl, redact } from "./redaction";
import { walkJsonValues } from "./json-walk";

const HOME = process.env.HOME ?? "";
export const CLIENT_CONFIGS: readonly [string, string][] = [
  ["claude_code_workspace", join(DEFAULT_WORKSPACE_ROOT, ".mcp.json")],
  ["claude_project_state", join(HOME, ".claude.json")],
  ["codex_user", join(HOME, ".codex", "config.toml")],
  ["codex_project", join(DEFAULT_WORKSPACE_ROOT, ".codex", "config.toml")],
  ["copilot_user", join(HOME, ".copilot", "mcp-config.json")],
  ["gemini_user", join(HOME, ".gemini", "settings.json")],
  ["cursor_user", join(HOME, ".cursor", "mcp.json")],
  ["vscode_workspace", join(DEFAULT_WORKSPACE_ROOT, ".vscode", "mcp.json")],
];

function extractJsonDatacoreEntries(path: string): JsonObject {
  const payload = readJsonObject(path);
  if (!payload) return { parse_error: "failed to parse JSON object" };
  const entries: JsonObject = {};
  walkJsonValues(payload, (node, path) => {
    const key = path.at(-1);
    if (key === "datacore" || key === "datacore-live") entries[path.join(".")] = redact(node);
  });
  return entries;
}

function extractTextDatacoreEntries(path: string): JsonObject {
  const text = readFileSync(path, "utf8");
  const lines = text.split(/\r?\n/);
  const matches: string[] = [];
  lines.forEach((line, index) => {
    if (!line.toLowerCase().includes("datacore")) return;
    const start = Math.max(0, index - 2);
    const end = Math.min(lines.length, index + 4);
    matches.push(String(redact(lines.slice(start, end).join("\n"))));
  });
  const urls = [...new Set(text.match(URL_RE) ?? [])]
    .filter(isDatacoreConfigUrl)
    .sort();
  return { matching_snippets: matches.slice(0, 20), urls: urls.slice(0, 20) };
}

function summarizeConfig(path: string): JsonObject {
  return extname(path) === ".json" ? extractJsonDatacoreEntries(path) : extractTextDatacoreEntries(path);
}

export function copyConfig(label: string, source: string, rawDir: string): JsonObject {
  const exists = existsSync(source);
  const info: JsonObject = { label, source_path: source, exists };
  if (!exists || !statSync(source).isFile()) return info;
  const extension = extname(source) || ".config";
  const destination = join(rawDir, `${label}${extension}`);
  copyFileSync(source, destination);
  chmodSync(destination, 0o600);
  return {
    ...info,
    backup_path: destination,
    ...fileMetadata(source),
    datacore_entries: summarizeConfig(source),
  };
}
