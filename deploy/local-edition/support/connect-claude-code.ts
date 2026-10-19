#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { join } from "node:path";

import { buildLocalRuntimeMcpUrl } from "./local-loopback";
import { mcpToolBundlesForDatacoreRoleAgent } from "@datacore/runtime-contracts/role-skills";

import { defaultRunner, type CommandRunner } from "./local-process";
import {
  loadLocalEditionEnv,
  requireCommand,
  runCommand,
} from "./local-edition-env";

export function connectClaudeCode(
  bundleDir: string,
  env: NodeJS.ProcessEnv,
  runner: CommandRunner = defaultRunner,
): void {
  requireCommand("claude", runner);
  loadLocalEditionEnv(bundleDir, env, { clientTokens: true });

  // The requested bundle is DERIVED from the agent id via the same resolver
  // Runtime grants with, rather than pinned to a literal. Pinning it was a second
  // expression of "which bundle does this identity get": Runtime resolves the grant
  // from role-skills by matching the agent id, while this header asserted a bundle
  // independently. The two could disagree, and changing the Claude Code identity to
  // the lifecycle-operator shape it is supposed to have would have made them
  // disagree immediately -- Runtime granting lifecycle_operator while this asked for
  // front_door. Reading the resolver means the header cannot drift from the grant.
  const agentId = env.CLAUDE_CODE_AGENT_ID?.trim();
  if (!agentId) {
    throw new Error(
      "CLAUDE_CODE_AGENT_ID is required in generated/client-tokens.env before connecting Claude Code.",
    );
  }
  const bundles = mcpToolBundlesForDatacoreRoleAgent(agentId);
  const toolBundle = bundles?.[0];
  if (!toolBundle) {
    throw new Error(
      `No Datacore role skill matches agent id "${agentId}", so no MCP tool bundle can be requested. `
      + "Check DATACORE_CLAUDE_CODE_AGENT_ID against the matchers in role-skills.ts.",
    );
  }
  const runtimePort = env.DATACORE_HTTP_PORT?.trim();
  if (!runtimePort) {
    throw new Error("DATACORE_HTTP_PORT is required in the Local Edition .env before connecting Claude Code.");
  }

  runCommand(
    "claude",
    [
      "mcp",
      "add",
      "--transport",
      "http",
      "datacore",
      buildLocalRuntimeMcpUrl(runtimePort),
      "--header",
      `Authorization: Bearer ${env.CLAUDE_CODE_TOKEN}`,
      "--header",
      `X-Datacore-MCP-Tool-Bundle: ${toolBundle}`,
    ],
    runner,
  );
  console.log(`Claude Code is configured for the local Datacore ${toolBundle} bundle.`);
}

export async function main(): Promise<number> {
  const bundleDir = process.env.DATACORE_LOCAL_BUNDLE_DIR || join(import.meta.dir, "..");
  try {
    connectClaudeCode(bundleDir, process.env);
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
