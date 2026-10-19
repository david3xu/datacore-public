import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { datacoreServerEntry } from "../../../src/client-config/claude-desktop/server-entry.ts";
import { verifyClaudeDesktopConfig } from "../../../src/client-config/claude-desktop/verify-config.ts";
import { writeClaudeDesktopConfig } from "../../../src/client-config/claude-desktop/write-config.ts";

function tempDir(): string {
  const dir = join(tmpdir(), `datacore-claude-desktop-config-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe("Claude Desktop config helper", () => {
  test("writes a generated Datacore MCP entry", () => {
    const root = tempDir();
    try {
      const outputPath = join(root, "nested", "claude_desktop_config.json");
      const bridgeScript = join(root, "bridge.sh");

      writeClaudeDesktopConfig({ outputPath, serverName: "datacore", bridgeScript, applyMode: false });

      expect(JSON.parse(readFileSync(outputPath, "utf8"))).toEqual({
        mcpServers: {
          datacore: { command: resolve(bridgeScript) },
        },
      });
      expect(readFileSync(outputPath, "utf8").endsWith("\n")).toBe(true);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("merges into an existing config in apply mode", () => {
    const root = tempDir();
    try {
      const outputPath = join(root, "claude_desktop_config.json");
      const bridgeScript = join(root, "bridge.sh");
      writeFileSync(outputPath, `${JSON.stringify({ mcpServers: { existing: { command: "/bin/true" } } })}\n`, "utf8");

      writeClaudeDesktopConfig({ outputPath, serverName: "datacore", bridgeScript, applyMode: true });

      expect(JSON.parse(readFileSync(outputPath, "utf8"))).toEqual({
        mcpServers: {
          existing: { command: "/bin/true" },
          datacore: { command: resolve(bridgeScript) },
        },
      });
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("verifies the expected Datacore MCP command", () => {
    const root = tempDir();
    try {
      const configPath = join(root, "claude_desktop_config.json");
      const bridgeScript = join(root, "bridge.sh");
      writeClaudeDesktopConfig({ outputPath: configPath, serverName: "datacore", bridgeScript, applyMode: false });

      expect(() => verifyClaudeDesktopConfig({ configPath, serverName: "datacore", bridgeScript })).not.toThrow();
      expect(() => verifyClaudeDesktopConfig({ configPath, serverName: "other", bridgeScript })).toThrow("mcpServers.other is missing.");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("normalizes bridge paths", () => {
    expect(datacoreServerEntry("bridge.sh")).toEqual({ command: resolve("bridge.sh") });
  });
});
