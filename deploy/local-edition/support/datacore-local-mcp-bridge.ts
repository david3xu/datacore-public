#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { join } from "node:path";

import { buildLocalRuntimeMcpUrl } from "./local-loopback";

import {
  loadLocalEditionEnv,
  requireClientTokens,
  requireAzureWorkerToken,
} from "./local-edition-env";
import { runStdioHttpMcpProxy } from "./mcp-stdio-http-proxy";

function parseAgentId(argv: readonly string[]): string {
  for (const arg of argv) {
    if (arg.startsWith("--agent-id=")) return arg.slice("--agent-id=".length);
  }
  return "";
}

export function parseToolBundle(argv: readonly string[], agentId: string): string {
  for (const arg of argv) {
    if (arg.startsWith("--tool-bundle=")) return arg.slice("--tool-bundle=".length);
  }
  if (agentId.startsWith("codex@")) return "implementation_worker";
  if (agentId.startsWith("copilot@")) return "review_worker";
  if (agentId.includes("lifecycle-operator") || agentId.includes("recovery-operator")) return "lifecycle_operator";
  return "";
}

export function clientTokenForAgent(bundleDir: string, agentId: string, env: NodeJS.ProcessEnv): string | undefined {
  const tokens = requireClientTokens(bundleDir);
  if (agentId === env.CLAUDE_CODE_AGENT_ID || agentId.includes("lifecycle-operator") || agentId.includes("recovery-operator")) {
    return tokens.CLAUDE_CODE_TOKEN?.trim() || undefined;
  }
  if (agentId === env.CLAUDE_DESKTOP_AGENT_ID) {
    return tokens.CLAUDE_DESKTOP_TOKEN?.trim() || undefined;
  }
  return undefined;
}

export async function main(argv: readonly string[] = process.argv.slice(2), env = process.env): Promise<number> {
  try {
    const bundleDir = env.DATACORE_LOCAL_BUNDLE_DIR ?? join(import.meta.dir, "..");
    env.DATACORE_LOCAL_BUNDLE_DIR = bundleDir;
    const agentId = parseAgentId(argv);
    if (!agentId) throw new Error("datacore-local-mcp-bridge.sh requires --agent-id=<id>");

    loadLocalEditionEnv(bundleDir, env, { clientTokens: true });
    const token = clientTokenForAgent(bundleDir, agentId, env)
      ?? requireAzureWorkerToken(bundleDir, agentId, env);
    return await runStdioHttpMcpProxy({
      bearerToken: token,
      runtimeMcpUrl: buildLocalRuntimeMcpUrl(env.DATACORE_HTTP_PORT),
      toolBundle: parseToolBundle(argv, agentId),
    });
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
