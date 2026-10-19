#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { join } from "node:path";

import { writeClaudeDesktopConfig } from "./config-files";
import { loadLocalEditionEnv } from "./local-edition-env";

export function writeLocalClaudeDesktopConfig(bundleDir: string, env: NodeJS.ProcessEnv): string {
  loadLocalEditionEnv(bundleDir, env, { clientTokens: true });
  const outputPath = join(bundleDir, "generated", "claude-desktop.mcp.json");
  writeClaudeDesktopConfig({ outputPath, bundleDir });
  console.log(`Claude Desktop MCP config written to ${outputPath}`);
  return outputPath;
}

export async function main(): Promise<number> {
  const bundleDir = process.env.DATACORE_LOCAL_BUNDLE_DIR || join(import.meta.dir, "..");
  try {
    writeLocalClaudeDesktopConfig(bundleDir, process.env);
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
