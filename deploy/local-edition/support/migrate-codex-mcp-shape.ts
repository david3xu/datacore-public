import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isJsonObject } from "@datacore/runtime-contracts/json";

import { DEFAULT_LOCAL_MCP_SERVER_NAME } from "./local-bundle-paths";

/**
 * Parsed shape of a stale URL-based codex MCP entry. The HTTP transport
 * for the Runtime MCP endpoint was deprecated in favor of a stdio bridge
 * subprocess; this module migrates configs from the old shape to the new.
 *
 * Old (stale) shape, as written by Local Edition bundles before stdio:
 *   [mcp_servers.datacore]
 *   url = "http://127.0.0.1:<port>/mcp"
 *   [mcp_servers.datacore.http_headers]
 *   Authorization = "Bearer dc_<agent-id>_<hex>"
 *   X-Datacore-MCP-Tool-Bundle = "<bundle>"
 *
 * New shape:
 *   [mcp_servers.datacore]
 *   command = "<bundleDir>/support/datacore-local-mcp-bridge.sh"
 *   args = ["--agent-id=<agent>", "--tool-bundle=<bundle>"]
 */
interface StaleEntry {
  readonly authorizationToken: string | null;
  readonly toolBundle: string | null;
}

/**
 * Bridge subprocess path inside the bundle. The MCP server name itself
 * lives in local-bundle-paths.ts so the host MCP server identity is
 * defined once across the whole local-edition surface.
 */
const BRIDGE_RELATIVE_PATH = "support/datacore-local-mcp-bridge.sh";

/** Worker tokens have the shape `dc_<agent-id>_<hex>`. */
function extractAgentIdFromBearerToken(token: string): string | null {
  const match = token.match(/^dc_(.+)_[0-9a-f]+$/);
  return match ? match[1]! : null;
}

function parseStaleEntry(content: string): StaleEntry | null {
  if (!new RegExp(`\\[mcp_servers\\.${DEFAULT_LOCAL_MCP_SERVER_NAME}\\]`).test(content)) return null;
  if (!/^url\s*=\s*"/m.test(content)) return null;
  const authMatch = content.match(/^Authorization\s*=\s*"Bearer\s+([^"]+)"/m);
  const bundleMatch = content.match(/^X-Datacore-MCP-Tool-Bundle\s*=\s*"([^"]+)"/m);
  return {
    authorizationToken: authMatch ? authMatch[1]! : null,
    toolBundle: bundleMatch ? bundleMatch[1]! : null,
  };
}

/**
 * One backup-suffix format shared across the bundle's mutation tools
 * (rotation script, env merger, this migrator). Operators searching for
 * `*.bak.*Z` find every machine-managed backup in one glob.
 */
function backupSuffix(): string {
  return new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

export interface MigrateResult {
  readonly migrated: boolean;
  readonly path: string;
  readonly agentId: string | null;
  readonly toolBundle: string | null;
  readonly backupPath: string | null;
  readonly reason?: string;
}

/**
 * Migrate a single codex config.toml file from the stale URL-shape MCP
 * entry to the current stdio command shape.
 *
 * Returns { migrated: false } unchanged when:
 *   - the file does not exist
 *   - the file does not contain a [mcp_servers.datacore] section
 *   - the section is already in the stdio (command) shape
 *   - the Authorization header is missing or unparseable (cannot recover
 *     the agent-id from a stale token; operator must re-run
 *     connect-claude-code.sh manually)
 *   - the X-Datacore-MCP-Tool-Bundle header is missing
 *
 * On a successful migration the original file is copied to
 * <path>.bak.<timestamp>Z before rewriting.
 */
export function migrateCodexMcpShape(configPath: string, bundleDir: string): MigrateResult {
  const base: Omit<MigrateResult, "migrated" | "backupPath"> = {
    path: configPath,
    agentId: null,
    toolBundle: null,
  };
  if (!existsSync(configPath)) {
    return { ...base, migrated: false, backupPath: null, reason: "file does not exist" };
  }
  const content = readFileSync(configPath, "utf8");
  const entry = parseStaleEntry(content);
  if (!entry) {
    return { ...base, migrated: false, backupPath: null, reason: "no stale [mcp_servers.datacore] url= entry" };
  }
  const agentId = entry.authorizationToken
    ? extractAgentIdFromBearerToken(entry.authorizationToken)
    : null;
  if (!agentId) {
    return {
      ...base,
      migrated: false,
      backupPath: null,
      toolBundle: entry.toolBundle,
      reason: "unparseable Authorization Bearer token; cannot recover agent-id",
    };
  }
  if (!entry.toolBundle) {
    return {
      ...base,
      migrated: false,
      backupPath: null,
      agentId,
      reason: "missing X-Datacore-MCP-Tool-Bundle header",
    };
  }
  const bridgePath = join(bundleDir, BRIDGE_RELATIVE_PATH);
  const newSection = [
    `[mcp_servers.${DEFAULT_LOCAL_MCP_SERVER_NAME}]`,
    `command = "${bridgePath}"`,
    `args = ["--agent-id=${agentId}", "--tool-bundle=${entry.toolBundle}"]`,
    "",
  ].join("\n");

  // Replace the stale section (and its http_headers child section) with
  // the new section. The boundary is the next top-level section header
  // that is NOT a child of mcp_servers.datacore.
  // No "m" flag — we want $ to mean end-of-string (so the lazy match keeps
  // extending until either the next non-child section or true EOF), not
  // end-of-line (which would stop the match immediately after the section
  // header on the very first newline).
  const sectionPattern = new RegExp(
    `\\[mcp_servers\\.${DEFAULT_LOCAL_MCP_SERVER_NAME}\\][\\s\\S]*?(?=\\n\\[(?!mcp_servers\\.${DEFAULT_LOCAL_MCP_SERVER_NAME}(\\.|\\]))|\\s*$)`,
  );
  const newContent = content.replace(sectionPattern, newSection);
  if (newContent === content) {
    return { ...base, migrated: false, backupPath: null, agentId, toolBundle: entry.toolBundle, reason: "section replacement produced no change" };
  }

  const backupPath = `${configPath}.bak.${backupSuffix()}`;
  writeFileSync(backupPath, content, "utf8");
  writeFileSync(configPath, newContent, "utf8");
  return {
    migrated: true,
    path: configPath,
    agentId,
    toolBundle: entry.toolBundle,
    backupPath,
  };
}

/**
 * Discover every codex config that could exist on this machine and run
 * migrateCodexMcpShape on each. Returns the list of migration outcomes
 * (both no-op and migrated) so the caller can surface what happened.
 *
 * Scans:
 *   1. ~/.codex/config.toml — the home-level codex configuration.
 *   2. Each registered project workspace path from the JSON-encoded
 *      DATACORE_WORKER_PROJECT_WORKSPACES env var. Codex reads
 *      <workspace>/.codex/config.toml when run inside a workspace.
 *
 * Workspaces with no codex config are silently skipped (return value
 * carries `migrated: false`).
 */
export function migrateAllCodexConfigs(
  bundleDir: string,
  env: NodeJS.ProcessEnv = process.env,
): readonly MigrateResult[] {
  const results: MigrateResult[] = [];
  const seen = new Set<string>();
  const considerPath = (configPath: string): void => {
    if (seen.has(configPath)) return;
    seen.add(configPath);
    results.push(migrateCodexMcpShape(configPath, bundleDir));
  };
  if (env.HOME) considerPath(join(env.HOME, ".codex", "config.toml"));
  const workspacesJson = env.DATACORE_WORKER_PROJECT_WORKSPACES;
  if (workspacesJson) {
    try {
      const parsed = JSON.parse(workspacesJson) as unknown;
      if (isJsonObject(parsed)) {
        for (const value of Object.values(parsed)) {
          if (typeof value === "string" && value !== "") {
            considerPath(join(value, ".codex", "config.toml"));
          }
        }
      }
    } catch {
      // Malformed env var; skip workspace scan.
    }
  }
  return results;
}
