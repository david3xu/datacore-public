import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { claudeDesktopPayload, launchAgentPlist, writeClaudeDesktopConfig, writeLaunchAgentPlist } from "./config-files";

function tempDir(): string {
  const dir = join(tmpdir(), `datacore-local-config-files-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe("Local Edition config file generators", () => {
  test("writes Claude Desktop MCP config with bundle-local bridge path", () => {
    const root = tempDir();
    try {
      const outputPath = join(root, "generated", "claude-desktop.mcp.json");
      writeClaudeDesktopConfig({ outputPath, bundleDir: root });
      expect(JSON.parse(readFileSync(outputPath, "utf8"))).toEqual(claudeDesktopPayload({ outputPath, bundleDir: root }));
      expect(JSON.parse(readFileSync(outputPath, "utf8")).mcpServers.datacore.command).toBe(resolve(root, "support", "claude-desktop-datacore-mcp.sh"));
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("renders launchd plist with escaped values", () => {
    const plist = launchAgentPlist({
      plistPath: "/tmp/agent.plist",
      label: "com.datacore.local&edition",
      launcherPath: "/tmp/start <now>.sh",
      stdoutPath: "/tmp/out.log",
      stderrPath: "/tmp/err.log",
    });
    expect(plist).toContain("com.datacore.local&amp;edition");
    expect(plist).toContain("/tmp/start &lt;now&gt;.sh");
    expect(plist).toContain("<key>RunAtLoad</key>");
    expect(plist).toContain("<true/>");
  });

  test("writes launch agent plist to disk", () => {
    const root = tempDir();
    try {
      const plistPath = join(root, "Library", "LaunchAgents", "com.datacore.local-edition.plist");
      writeLaunchAgentPlist({
        plistPath,
        label: "com.datacore.local-edition",
        launcherPath: join(root, "start.sh"),
        stdoutPath: join(root, "out.log"),
        stderrPath: join(root, "err.log"),
      });
      expect(readFileSync(plistPath, "utf8")).toContain("com.datacore.local-edition");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
