import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { migrateAllCodexConfigs, migrateCodexMcpShape } from "./migrate-codex-mcp-shape";

function tempDir(): string {
  const dir = join(tmpdir(), `datacore-codex-mcp-shape-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

const STALE_CONFIG = [
  "[mcp_servers.datacore]",
  'url = "http://127.0.0.1:53123/mcp"',
  "",
  "[mcp_servers.datacore.http_headers]",
  'Authorization = "Bearer dc_claude-code-local-20260514_d79e2923455078ad7b4a8221e49c6793ecef5a9111362a07"',
  'X-Datacore-MCP-Tool-Bundle = "lifecycle_operator"',
  "",
].join("\n");

const CURRENT_CONFIG = [
  "[mcp_servers.datacore]",
  'command = "/some/bundle/support/datacore-local-mcp-bridge.sh"',
  'args = ["--agent-id=codex@azure-gpt-5.4", "--tool-bundle=implementation_worker"]',
  "",
].join("\n");

describe("migrateCodexMcpShape", () => {
  test("rewrites stale URL-based config to stdio command shape", () => {
    const dir = tempDir();
    try {
      const configPath = join(dir, "config.toml");
      writeFileSync(configPath, STALE_CONFIG, "utf8");
      const bundleDir = "/Users/example/Applications/datacore-local/current";

      const result = migrateCodexMcpShape(configPath, bundleDir);

      expect(result.migrated).toBe(true);
      expect(result.agentId).toBe("claude-code-local-20260514");
      expect(result.toolBundle).toBe("lifecycle_operator");
      expect(result.backupPath).not.toBeNull();
      expect(existsSync(result.backupPath!)).toBe(true);
      // Backup preserves the original
      expect(readFileSync(result.backupPath!, "utf8")).toBe(STALE_CONFIG);

      // New file has the stdio shape and points at the bundle bridge
      const rewritten = readFileSync(configPath, "utf8");
      expect(rewritten).toContain("[mcp_servers.datacore]");
      expect(rewritten).toContain(`command = "${bundleDir}/support/datacore-local-mcp-bridge.sh"`);
      expect(rewritten).toContain('args = ["--agent-id=claude-code-local-20260514", "--tool-bundle=lifecycle_operator"]');
      // Stale fields gone
      expect(rewritten).not.toContain("url =");
      expect(rewritten).not.toContain("[mcp_servers.datacore.http_headers]");
      expect(rewritten).not.toContain("Authorization");
      expect(rewritten).not.toContain("Bearer");
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("is a no-op on an already-current stdio config", () => {
    const dir = tempDir();
    try {
      const configPath = join(dir, "config.toml");
      writeFileSync(configPath, CURRENT_CONFIG, "utf8");
      const result = migrateCodexMcpShape(configPath, "/some/bundle");
      expect(result.migrated).toBe(false);
      expect(result.backupPath).toBeNull();
      // File is unchanged
      expect(readFileSync(configPath, "utf8")).toBe(CURRENT_CONFIG);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("is a no-op on a missing file", () => {
    const dir = tempDir();
    try {
      const result = migrateCodexMcpShape(join(dir, "nonexistent.toml"), "/some/bundle");
      expect(result.migrated).toBe(false);
      expect(result.reason).toContain("does not exist");
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("aborts safely on unparseable bearer token (file untouched)", () => {
    const dir = tempDir();
    try {
      const malformed = [
        "[mcp_servers.datacore]",
        'url = "http://127.0.0.1:53123/mcp"',
        "",
        "[mcp_servers.datacore.http_headers]",
        'Authorization = "Bearer not-a-valid-token"',
        'X-Datacore-MCP-Tool-Bundle = "lifecycle_operator"',
        "",
      ].join("\n");
      const configPath = join(dir, "config.toml");
      writeFileSync(configPath, malformed, "utf8");

      const result = migrateCodexMcpShape(configPath, "/some/bundle");

      expect(result.migrated).toBe(false);
      expect(result.agentId).toBeNull();
      expect(result.reason).toContain("Authorization");
      // File is untouched
      expect(readFileSync(configPath, "utf8")).toBe(malformed);
      // No backup was created
      expect(result.backupPath).toBeNull();
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  test("aborts safely when X-Datacore-MCP-Tool-Bundle is missing", () => {
    const dir = tempDir();
    try {
      const noBundle = [
        "[mcp_servers.datacore]",
        'url = "http://127.0.0.1:53123/mcp"',
        "",
        "[mcp_servers.datacore.http_headers]",
        'Authorization = "Bearer dc_some-agent_d79e29234550"',
        "",
      ].join("\n");
      const configPath = join(dir, "config.toml");
      writeFileSync(configPath, noBundle, "utf8");

      const result = migrateCodexMcpShape(configPath, "/some/bundle");

      expect(result.migrated).toBe(false);
      expect(result.agentId).toBe("some-agent");
      expect(result.toolBundle).toBeNull();
      expect(result.reason).toContain("X-Datacore-MCP-Tool-Bundle");
      expect(readFileSync(configPath, "utf8")).toBe(noBundle);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});

describe("migrateAllCodexConfigs", () => {
  test("scans home + workspaces and migrates only stale ones", () => {
    const root = tempDir();
    try {
      // Build a fake HOME with a stale ~/.codex/config.toml
      const fakeHome = join(root, "home");
      mkdirSync(join(fakeHome, ".codex"), { recursive: true });
      writeFileSync(join(fakeHome, ".codex", "config.toml"), STALE_CONFIG, "utf8");

      // Two workspaces — one with stale, one with current.
      const ws1 = join(root, "ws1");
      const ws2 = join(root, "ws2");
      mkdirSync(join(ws1, ".codex"), { recursive: true });
      mkdirSync(join(ws2, ".codex"), { recursive: true });
      writeFileSync(join(ws1, ".codex", "config.toml"), STALE_CONFIG, "utf8");
      writeFileSync(join(ws2, ".codex", "config.toml"), CURRENT_CONFIG, "utf8");
      // A third "workspace" entry pointing at a path with no codex config
      const ws3 = join(root, "ws3-no-codex");
      mkdirSync(ws3, { recursive: true });

      const env: NodeJS.ProcessEnv = {
        HOME: fakeHome,
        DATACORE_WORKER_PROJECT_WORKSPACES: JSON.stringify({
          alpha: ws1,
          beta: ws2,
          gamma: ws3,
        }),
      };

      const results = migrateAllCodexConfigs("/some/bundle", env);
      const migrated = results.filter((r) => r.migrated);

      // Two migrations: home + ws1. ws2 is current (no-op), ws3 has no codex config.
      expect(migrated.length).toBe(2);
      const migratedPaths = migrated.map((r) => r.path).sort();
      expect(migratedPaths).toEqual([
        join(fakeHome, ".codex", "config.toml"),
        join(ws1, ".codex", "config.toml"),
      ].sort());

      // The current-shape file in ws2 was NOT touched
      expect(readFileSync(join(ws2, ".codex", "config.toml"), "utf8")).toBe(CURRENT_CONFIG);

      // Backup files exist for the migrated configs
      for (const m of migrated) {
        expect(m.backupPath).not.toBeNull();
        expect(existsSync(m.backupPath!)).toBe(true);
      }
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("deduplicates a workspace that coincidentally equals HOME", () => {
    const root = tempDir();
    try {
      // HOME == workspace path → the same .codex/config.toml is reached twice.
      mkdirSync(join(root, ".codex"), { recursive: true });
      writeFileSync(join(root, ".codex", "config.toml"), STALE_CONFIG, "utf8");

      const env: NodeJS.ProcessEnv = {
        HOME: root,
        DATACORE_WORKER_PROJECT_WORKSPACES: JSON.stringify({ home_ws: root }),
      };

      const results = migrateAllCodexConfigs("/some/bundle", env);
      // Only ONE migration should happen even though HOME and workspace
      // resolve to the same .codex/config.toml.
      expect(results.length).toBe(1);
      expect(results[0]!.migrated).toBe(true);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("tolerates malformed DATACORE_WORKER_PROJECT_WORKSPACES JSON", () => {
    const root = tempDir();
    try {
      mkdirSync(join(root, ".codex"), { recursive: true });
      writeFileSync(join(root, ".codex", "config.toml"), STALE_CONFIG, "utf8");

      const env: NodeJS.ProcessEnv = {
        HOME: root,
        DATACORE_WORKER_PROJECT_WORKSPACES: "{not valid json",
      };

      // Should still migrate the home-level config and not throw.
      const results = migrateAllCodexConfigs("/some/bundle", env);
      expect(results.length).toBe(1);
      expect(results[0]!.migrated).toBe(true);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
