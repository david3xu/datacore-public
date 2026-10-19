import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { AUTO_WORKFLOW_REQUIRED_TOOLS, parseOptions, probeLauncher } from "../src/mcp-launcher-probe";

function tempDir(): string {
  const dir = join(tmpdir(), `datacore-local-mcp-launcher-probe-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function writeLauncher(root: string, toolNames: readonly string[]): string {
  const launcherPath = join(root, "launcher.sh");
  const response = JSON.stringify({
    jsonrpc: "2.0",
    id: 2,
    result: {
      tools: toolNames.map((name) => ({ name, inputSchema: { type: "object" } })),
    },
  });
  writeFileSync(
    launcherPath,
    `#!/bin/sh
printf '%s\\n' '${response.replaceAll("'", "'\\''")}'
`,
    "utf8",
  );
  chmodSync(launcherPath, 0o755);
  return launcherPath;
}

describe("Local Edition MCP launcher probe", () => {
  test("parses default auto-workflow required tool set", () => {
    const options = parseOptions(["--launcher", "/tmp/bridge.sh"]);
    expect(options.launcherPath).toBe("/tmp/bridge.sh");
    expect(options.requiredTools).toEqual(AUTO_WORKFLOW_REQUIRED_TOOLS);
    expect(options.timeoutMs).toBe(15000);
  });

  test("requires timeout values to be whole positive integers", () => {
    expect(parseOptions(["--launcher", "/tmp/bridge.sh", "--timeout-ms", " 5000 "]).timeoutMs).toBe(5000);
    for (const value of ["0", "-1", "1.5", "12ms"]) {
      expect(() => parseOptions(["--launcher", "/tmp/bridge.sh", "--timeout-ms", value])).toThrow(
        "--timeout-ms must be a positive integer",
      );
    }
  });

  test("reports no missing tools when launcher exposes required tools", async () => {
    const root = tempDir();
    try {
      const launcherPath = writeLauncher(root, AUTO_WORKFLOW_REQUIRED_TOOLS);
      const result = await probeLauncher({
        launcherPath,
        requiredTools: AUTO_WORKFLOW_REQUIRED_TOOLS,
        timeoutMs: 5000,
      });
      expect(result.missingTools).toEqual([]);
      expect(result.toolNames).toEqual(AUTO_WORKFLOW_REQUIRED_TOOLS);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("reports missing tools from a reduced launcher surface", async () => {
    const root = tempDir();
    try {
      const launcherPath = writeLauncher(root, ["get_workers", "log_event"]);
      const result = await probeLauncher({
        launcherPath,
        requiredTools: ["front_door_briefing", "get_workers"],
        timeoutMs: 5000,
      });
      expect(result.missingTools).toEqual(["front_door_briefing"]);
      expect(result.toolNames).toEqual(["get_workers", "log_event"]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
