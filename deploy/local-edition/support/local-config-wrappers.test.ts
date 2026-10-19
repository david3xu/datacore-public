import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { connectClaudeCode } from "./connect-claude-code";
import {
  resolveCaptureRuntimeUrl,
  resolveCaptureToken,
} from "./datacore-local-memory-capture";
import { installMacosLoginAgent } from "./install-macos-login-agent";
import { runDatacoreStatus } from "./run-datacore-status";
import { writeLocalClaudeDesktopConfig } from "./write-claude-desktop-config";
import { startDatacoreLocalLogin } from "./launchd/start-datacore-local-login";
import type { CommandRunner } from "./local-process";

function createBundle(): { readonly bundleDir: string; readonly homeDir: string } {
  const bundleDir = mkdtempSync(join(tmpdir(), "datacore-local-config-wrapper-"));
  const homeDir = join(bundleDir, "home");
  mkdirSync(join(bundleDir, "generated"), { recursive: true });
  mkdirSync(homeDir, { recursive: true });
  writeFileSync(
    join(bundleDir, ".env"),
      [
        `DATACORE_HOME=${homeDir}`,
        "DATACORE_HTTP_PORT=53123",
        "DATACORE_STATUS_PROJECT=operator-selected-project",
        "",
      ].join("\n"),
    "utf8",
  );
  writeFileSync(
    join(bundleDir, "generated", "client-tokens.env"),
    "CLAUDE_DESKTOP_TOKEN=desktop-token\nCLAUDE_CODE_TOKEN=code-token\n",
    "utf8",
  );
  return { bundleDir, homeDir };
}

describe("Local Edition config/status wrappers", () => {
  test("writes Claude Desktop config from bundle state", () => {
    const { bundleDir } = createBundle();
    try {
      const outputPath = writeLocalClaudeDesktopConfig(bundleDir, {});
      expect(outputPath).toBe(join(bundleDir, "generated", "claude-desktop.mcp.json"));
      expect(JSON.parse(readFileSync(outputPath, "utf8")).mcpServers.datacore.command).toBe(
        join(bundleDir, "support", "claude-desktop-datacore-mcp.sh"),
      );
    } finally {
      rmSync(bundleDir, { force: true, recursive: true });
    }
  });

  test("requests the bundle its agent id resolves to, not a pinned one", () => {
    // The header used to be pinned to front_door regardless of identity, which was a
    // second expression of "which bundle does this identity get" alongside Runtime's
    // role-skills resolution. Deriving it means the requested bundle cannot disagree
    // with the granted one. Both directions are asserted so a future pin is caught.
    const { bundleDir } = createBundle();
    const calls: string[] = [];
    const runner: CommandRunner = (command, args) => {
      calls.push([command, ...args].join(" "));
      return { status: 0 };
    };
    try {
      // A lifecycle-operator identity resolves to the recovery bundle.
      connectClaudeCode(
        bundleDir,
        { CLAUDE_CODE_AGENT_ID: "claude-code-lifecycle-operator-local-20260514" },
        runner,
      );
      expect(calls.at(-1)).toContain("X-Datacore-MCP-Tool-Bundle: lifecycle_operator");

      // A plain front-door identity still resolves to front_door.
      connectClaudeCode(bundleDir, { CLAUDE_CODE_AGENT_ID: "claude-code-local-20260514" }, runner);
      expect(calls.at(-1)).toContain("X-Datacore-MCP-Tool-Bundle: front_door");

      // The token still comes from the bundle's generated client tokens.
      expect(calls.at(-1)).toContain("Authorization: Bearer code-token");
    } finally {
      rmSync(bundleDir, { force: true, recursive: true });
    }
  });

  test("refuses to connect when no agent id is available to resolve a bundle from", () => {
    // Failing loudly beats silently requesting a default bundle the identity may not
    // be granted, which would surface later as an opaque authorization error.
    const { bundleDir } = createBundle();
    const runner: CommandRunner = () => ({ status: 0 });
    try {
      expect(() => connectClaudeCode(bundleDir, {}, runner)).toThrow("CLAUDE_CODE_AGENT_ID");
    } finally {
      rmSync(bundleDir, { force: true, recursive: true });
    }
  });

  test("installs macOS login agent plist and restarts launchctl job", () => {
    const { bundleDir, homeDir } = createBundle();
    const fakeHome = join(bundleDir, "fake-home");
    const calls: string[] = [];
    const runner: CommandRunner = (command, args, options) => {
      calls.push([command, ...args].join(" "));
      if (command === "id") return { status: 0, stdout: "501\n" };
      return { status: 0 };
    };
    try {
      const plistPath = installMacosLoginAgent(bundleDir, { HOME: fakeHome }, runner);
      expect(plistPath).toBe(join(fakeHome, "Library", "LaunchAgents", "com.datacore.local-edition.plist"));
      expect(existsSync(join(homeDir, "launchd"))).toBe(true);
      expect(readFileSync(plistPath, "utf8")).toContain(join(bundleDir, "support", "launchd", "start-datacore-local-login.sh"));
      expect(calls).toContain(`launchctl bootstrap gui/501 ${plistPath}`);
      expect(calls).toContain("launchctl kickstart -k gui/501/com.datacore.local-edition");
    } finally {
      rmSync(bundleDir, { force: true, recursive: true });
    }
  });

  test("loads bundle env before delegating datacore-status help", async () => {
    const { bundleDir } = createBundle();
    const calls: string[] = [];
    const runner: CommandRunner = (command, args) => {
      calls.push([command, ...args].join(" "));
      return { status: 0 };
    };
    try {
      const env: NodeJS.ProcessEnv = { PATH: "/usr/bin" };
      const exitCode = await runDatacoreStatus(bundleDir, ["--help"], env, runner);
      expect(exitCode).toBe(0);
      expect(env.DATACORE_HTTP_PORT).toBe("53123");
      expect(env.CLAUDE_DESKTOP_TOKEN).toBe("desktop-token");
      expect(env.PATH?.startsWith("/opt/homebrew/bin:")).toBe(true);
      expect(calls).toContain('sh -lc command -v "$1" >/dev/null 2>&1 sh docker');
    } finally {
      rmSync(bundleDir, { force: true, recursive: true });
    }
  });

  test("memory capture prefers the bundle loopback Runtime URL over inherited runtime env", () => {
    const { bundleDir } = createBundle();
    try {
      const env: NodeJS.ProcessEnv = {
        DATACORE_HTTP_PORT: "53123",
        DATACORE_RUNTIME_URL: "http://127.0.0.1:59999",
      };
      expect(resolveCaptureRuntimeUrl(env)).toBe("http://127.0.0.1:53123");
      env.DATACORE_MEMORY_CAPTURE_RUNTIME_URL = "http://127.0.0.1:54444";
      expect(resolveCaptureRuntimeUrl(env)).toBe("http://127.0.0.1:54444");
    } finally {
      rmSync(bundleDir, { force: true, recursive: true });
    }
  });

  test("memory capture prefers bundle client tokens over inherited runtime token", () => {
    const { bundleDir } = createBundle();
    try {
      const env: NodeJS.ProcessEnv = {
        CLAUDE_CODE_TOKEN: "ambient-code-token",
        DATACORE_CLAUDE_CODE_AGENT_ID: "claude-code@test",
        DATACORE_RUNTIME_BEARER_TOKEN: "ambient-runtime-token",
      };
      const clientTokens = {
        CLAUDE_CODE_TOKEN: "bundle-code-token",
        CLAUDE_DESKTOP_TOKEN: "bundle-desktop-token",
      };
      expect(resolveCaptureToken(bundleDir, "claude-code@test", env, clientTokens)).toBe(
        "bundle-code-token",
      );
      expect(resolveCaptureToken(bundleDir, "local-edition", env, clientTokens)).toBe(
        "bundle-code-token",
      );
    } finally {
      rmSync(bundleDir, { force: true, recursive: true });
    }
  });

  test("starts colima before Local Edition login autostart when docker is down", async () => {
    const { bundleDir } = createBundle();
    const calls: string[] = [];
    const runner: CommandRunner = (command, args) => {
      calls.push([command, ...args].join(" "));
      if (command === "/opt/docker" && args[0] === "info") {
        const dockerInfoCalls = calls.filter((call) => call === "/opt/docker info").length;
        return { status: dockerInfoCalls > 1 ? 0 : 1 };
      }
      return { status: 0 };
    };
    try {
      const exitCode = await startDatacoreLocalLogin(
        bundleDir,
        {},
        {
          runner,
          resolveCommand: (command) => (command === "docker" ? "/opt/docker" : command === "colima" ? "/opt/colima" : undefined),
          sleep: async () => {},
        },
      );
      expect(exitCode).toBe(0);
      expect(calls).toContain("/opt/colima start");
      expect(calls).toContain(join(bundleDir, "start-datacore-local.sh"));
    } finally {
      rmSync(bundleDir, { force: true, recursive: true });
    }
  });
});
