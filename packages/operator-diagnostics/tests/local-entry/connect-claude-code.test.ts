import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createConnectClaudeCodeCommand } from "../../src/local-entry/connect-claude-code";

function tempDir(): string {
  const dir = join(tmpdir(), `datacore-connect-claude-code-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe("connect Claude Code command", () => {
  test("builds the repoint command from root and token env files", () => {
    const rootDir = tempDir();
    const artifactDir = join(rootDir, ".tmp", "basic-local-entry");
    const tokenEnv = join(artifactDir, "client-tokens.env");
    try {
      mkdirSync(artifactDir, { recursive: true });
      writeFileSync(
        join(rootDir, ".env"),
        [
          "DATACORE_RUNTIME_URL=https://runtime.example.com/root/",
          "DATACORE_COORDINATOR_URL=https://coordinator.example.com/",
          "DATACORE_GATEWAY_URL=https://gateway.example.com/",
          "",
        ].join("\n"),
        "utf8",
      );
      writeFileSync(tokenEnv, "CLAUDE_CODE_TOKEN=code-token\n", "utf8");

      expect(createConnectClaudeCodeCommand({
        rootDir,
        artifactDir,
        workspaceRoot: "/tmp/workspace",
        apply: false,
        backupDir: "/tmp/backups",
      }, { DATACORE_BASIC_LOCAL_ENTRY_TOKEN_ENV: tokenEnv })).toEqual([
        "bash",
        join(rootDir, "scripts", "basic-local-entry", "repoint-runtime-mcp-clients.sh"),
        "--client",
        "claude_code",
        "--client",
        "claude_project",
        "--runtime-url",
        "https://runtime.example.com/root/mcp",
        "--token",
        "code-token",
        "--workspace-root",
        "/tmp/workspace",
        "--claude-project-path",
        "/tmp/workspace",
        "--output",
        join(artifactDir, "claude-code-repoint-report.json"),
        "--backup-dir",
        "/tmp/backups",
      ]);
    } finally {
      rmSync(rootDir, { force: true, recursive: true });
    }
  });
});
