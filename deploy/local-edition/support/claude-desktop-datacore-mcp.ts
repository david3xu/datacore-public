#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { join } from "node:path";

import { buildLocalRuntimeMcpUrl } from "./local-loopback";
import { runStdioHttpMcpProxy } from "./mcp-stdio-http-proxy";

import {
  loadLocalEditionEnv,
} from "./local-edition-env";

export async function main(_argv: readonly string[] = process.argv.slice(2), env = process.env): Promise<number> {
  try {
    const bundleDir = env.DATACORE_LOCAL_BUNDLE_DIR ?? join(import.meta.dir, "..");
    env.DATACORE_LOCAL_BUNDLE_DIR = bundleDir;

    loadLocalEditionEnv(bundleDir, env, { clientTokens: true });
    if (!env.CLAUDE_DESKTOP_TOKEN) {
      throw new Error("Missing CLAUDE_DESKTOP_TOKEN. Run ./install-datacore-local.sh first.");
    }
    return await runStdioHttpMcpProxy({
      bearerToken: env.CLAUDE_DESKTOP_TOKEN,
      runtimeMcpUrl: buildLocalRuntimeMcpUrl(env.DATACORE_HTTP_PORT),
      toolBundle: "front_door",
    });
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
