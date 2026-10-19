// Proxies one hosted worker's stdio MCP session to Runtime using the bridge credential.
import { mcpToolBundlesForDatacoreRoleAgent } from "@datacore/runtime-contracts/role-skills";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { runStdioHttpMcpProxy } from "@datacore/workspace-tooling/mcp-stdio-http-proxy";

function argumentValue(argv: readonly string[], name: string): string {
  const prefix = `${name}=`;
  for (const arg of argv) {
    if (arg.startsWith(prefix)) return arg.slice(prefix.length).trim();
  }
  return "";
}

export function hostedMcpBridgeOptions(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
): Parameters<typeof runStdioHttpMcpProxy>[0] {
  const forwardedAgentId = argumentValue(argv, "--agent-id");
  const toolBundle = argumentValue(argv, "--tool-bundle");
  const base = (env.DATACORE_RUNTIME_URL ?? "").trim().replace(/\/+$/, "");
  const bearerToken = (env.DATACORE_RUNTIME_BEARER_TOKEN ?? "").trim();

  if (!forwardedAgentId) throw new Error("--agent-id=<id> is required.");
  if (!toolBundle) throw new Error("--tool-bundle=<name> is required.");
  const expectedBundle = mcpToolBundlesForDatacoreRoleAgent(forwardedAgentId)?.[0];
  if (toolBundle !== expectedBundle) {
    throw new Error(`Worker ${JSON.stringify(forwardedAgentId)} is not granted MCP bundle ${JSON.stringify(toolBundle)}.`);
  }
  if (!base) throw new Error("DATACORE_RUNTIME_URL is required.");
  if (!bearerToken) throw new Error("DATACORE_RUNTIME_BEARER_TOKEN is required.");

  return {
    bearerToken,
    forwardedAgentId,
    runtimeMcpUrl: `${base}/mcp`,
    toolBundle,
  };
}

export async function runHostedMcpBridge(
  argv: readonly string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  try {
    return await runStdioHttpMcpProxy(hostedMcpBridgeOptions(argv, env));
  } catch (error) {
    console.error(`datacore-hosted-mcp-bridge: ${errorMessage(error)}`);
    return 1;
  }
}

if (import.meta.main) process.exit(await runHostedMcpBridge());
