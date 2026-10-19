import { describe, expect, test } from "bun:test";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createBridgeCommand } from "../../../src/client-config/claude-desktop/bridge-command";
import { bridgeUsage } from "../../../src/client-config/claude-desktop/run";
import { runWriteFlow } from "../../../src/client-config/claude-desktop/run-flows";

function tempDir(): string {
  const dir = join(tmpdir(), `datacore-claude-desktop-run-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe("Claude Desktop config run helpers", () => {
  test("bridge wrapper remains invocable for help smoke", () => {
    const root = resolve(import.meta.dir, "../../../../..");
    const result = Bun.spawnSync({
      cmd: ["bash", join(root, "scripts/claude-desktop-datacore-mcp.sh"), "--help"],
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(result.exitCode).toBe(0);
  });

  test("bridge command uses local token env and runtime MCP URL", () => {
    const root = tempDir();
    try {
      const binDir = join(root, "bin");
      const artifactDir = join(root, ".tmp", "basic-local-entry");
      mkdirSync(binDir, { recursive: true });
      mkdirSync(artifactDir, { recursive: true });
      const npxPath = join(binDir, "npx");
      const tokenEnvPath = join(artifactDir, "client-tokens.env");
      writeFileSync(npxPath, "#!/usr/bin/env bash\nexit 0\n", "utf8");
      chmodSync(npxPath, 0o755);
      writeFileSync(tokenEnvPath, "CLAUDE_DESKTOP_TOKEN=desktop-token\n", "utf8");

      const command = createBridgeCommand({
        rootDir: root,
        tokenEnvPath,
        env: {
          PATH: binDir,
          DATACORE_RUNTIME_URL: "http://runtime.example.com/datacore/",
        },
        commandCandidates: ["npx"],
      });

      expect(command.command).toEqual([
        npxPath,
        "-y",
        "mcp-remote",
        "http://runtime.example.com/datacore/mcp",
        "--transport",
        "http-only",
        "--allow-http",
        "--header",
        "Authorization:Bearer desktop-token",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("bridge command requires a Claude Desktop token and npx", () => {
    const root = tempDir();
    try {
      const tokenEnvPath = join(root, "client-tokens.env");
      writeFileSync(tokenEnvPath, "CLAUDE_CODE_TOKEN=code-token\n", "utf8");

      expect(() => createBridgeCommand({
        rootDir: root,
        tokenEnvPath,
        env: { PATH: "" },
        commandCandidates: ["npx"],
      })).toThrow("CLAUDE_DESKTOP_TOKEN is missing");

      writeFileSync(tokenEnvPath, "CLAUDE_DESKTOP_TOKEN=desktop-token\n", "utf8");
      expect(() => createBridgeCommand({
        rootDir: root,
        tokenEnvPath,
        env: { PATH: "" },
        commandCandidates: ["npx"],
      })).toThrow("requires npx");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("bridge help documents the stable shell command", () => {
    expect(bridgeUsage()).toContain("bash scripts/claude-desktop-datacore-mcp.sh");
  });

  test("run module exposes its CLI helpers", async () => {
    const module = await import("../../../src/client-config/claude-desktop/run");

    expect(typeof module.bridgeUsage).toBe("function");
    expect(typeof module.main).toBe("function");
  });

  test("write flow preserves apply-mode backup target shape", async () => {
    const root = tempDir();
    try {
      const artifactDir = join(root, ".tmp", "basic-local-entry");
      mkdirSync(artifactDir, { recursive: true });
      const tokenEnvPath = join(artifactDir, "client-tokens.env");
      writeFileSync(tokenEnvPath, "CLAUDE_DESKTOP_TOKEN=x\n", "utf8");
      const outputPath = join(artifactDir, "claude_desktop_config.json");

      const exitCode = await runWriteFlow({
        rootDir: resolve(import.meta.dir, "../../.."),
        artifactDir,
        apply: false,
        backupDir: join(artifactDir, "backups"),
        outputPath,
        serverName: "datacore",
        bridgeScript: join(resolve(import.meta.dir, "../../.."), "scripts", "claude-desktop-datacore-mcp.sh"),
        tokenEnvPath,
      });

      expect(exitCode).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
