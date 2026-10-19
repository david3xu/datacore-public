import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { clientTokenForAgent, parseToolBundle } from "./datacore-local-mcp-bridge";

function tempBundle(): string {
  const dir = join(tmpdir(), `datacore-local-mcp-bridge-${crypto.randomUUID()}`);
  mkdirSync(join(dir, "generated"), { recursive: true });
  writeFileSync(
    join(dir, "generated", "client-tokens.env"),
    [
      "CLAUDE_DESKTOP_AGENT_ID=claude-desktop-local",
      "CLAUDE_DESKTOP_TOKEN=desktop-token",
      "CLAUDE_CODE_AGENT_ID=claude-code-lifecycle-operator-local",
      "CLAUDE_CODE_TOKEN=code-token",
      "",
    ].join("\n"),
    "utf8",
  );
  return dir;
}

describe("datacore-local-mcp-bridge role mapping", () => {
  test("infers role-scoped MCP bundle from worker identity", () => {
    expect(parseToolBundle([], "codex@azure-gpt-5.4")).toBe("implementation_worker");
    expect(parseToolBundle([], "copilot@azure-gpt-5.5")).toBe("review_worker");
    expect(parseToolBundle([], "claude-code-lifecycle-operator-local-20260514")).toBe("lifecycle_operator");
    expect(parseToolBundle(["--tool-bundle=review_worker"], "claude-code-lifecycle-operator-local-20260514")).toBe("review_worker");
  });

  test("uses client tokens for Claude Desktop and Claude Code lifecycle-operator identities", () => {
    const bundleDir = tempBundle();
    try {
      const env = {
        CLAUDE_CODE_AGENT_ID: "claude-code-lifecycle-operator-local",
        CLAUDE_DESKTOP_AGENT_ID: "claude-desktop-local",
      } as NodeJS.ProcessEnv;

      expect(clientTokenForAgent(bundleDir, "claude-desktop-local", env)).toBe("desktop-token");
      expect(clientTokenForAgent(bundleDir, "claude-code-lifecycle-operator-local", env)).toBe("code-token");
      expect(clientTokenForAgent(bundleDir, "claude-code-lifecycle-operator-local-20260514", env)).toBe("code-token");
      expect(clientTokenForAgent(bundleDir, "codex@azure-gpt-5.4", env)).toBeUndefined();
    } finally {
      rmSync(bundleDir, { force: true, recursive: true });
    }
  });
});
