#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { prettyJson } from "@datacore/workspace-tooling/json";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export interface ClaudeDesktopConfigOptions {
  readonly outputPath: string;
  readonly bundleDir: string;
}

export interface LaunchAgentOptions {
  readonly plistPath: string;
  readonly label: string;
  readonly launcherPath: string;
  readonly stdoutPath: string;
  readonly stderrPath: string;
}

function requireValue(argv: readonly string[], index: number): string {
  const value = argv[index + 1];
  if (!value) throw new Error(`${argv[index]} requires a value`);
  return value;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function claudeDesktopPayload(options: ClaudeDesktopConfigOptions): unknown {
  return {
    mcpServers: {
      datacore: {
        command: resolve(options.bundleDir, "support", "claude-desktop-datacore-mcp.sh"),
      },
    },
  };
}

export function writeClaudeDesktopConfig(options: ClaudeDesktopConfigOptions): void {
  mkdirSync(dirname(options.outputPath), { recursive: true });
  writeFileSync(options.outputPath, `${prettyJson(claudeDesktopPayload(options))}\n`, "utf8");
}

export function launchAgentPlist(options: LaunchAgentOptions): string {
  const pathValue = "/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/local/sbin:/usr/bin:/bin:/usr/sbin:/sbin";
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${escapeXml(options.label)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escapeXml(options.launcherPath)}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <false/>
  <key>StandardOutPath</key>
  <string>${escapeXml(options.stdoutPath)}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(options.stderrPath)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${escapeXml(pathValue)}</string>
  </dict>
</dict>
</plist>
`;
}

export function writeLaunchAgentPlist(options: LaunchAgentOptions): void {
  mkdirSync(dirname(options.plistPath), { recursive: true });
  writeFileSync(options.plistPath, launchAgentPlist(options), "utf8");
}

function parseArgs(argv: readonly string[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument: ${arg}`);
    values[arg] = requireValue(argv, index);
    index += 1;
  }
  return values;
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const [command, ...rest] = argv;
  try {
    if (command === "claude-desktop") {
      const values = parseArgs(rest);
      writeClaudeDesktopConfig({ outputPath: values["--output"], bundleDir: values["--bundle-dir"] });
      return 0;
    }
    if (command === "launch-agent") {
      const values = parseArgs(rest);
      writeLaunchAgentPlist({
        plistPath: values["--plist"],
        label: values["--label"],
        launcherPath: values["--launcher"],
        stdoutPath: values["--stdout"],
        stderrPath: values["--stderr"],
      });
      return 0;
    }
    console.error("Usage: config-files.ts <claude-desktop|launch-agent> [options]");
    return 2;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(main());
