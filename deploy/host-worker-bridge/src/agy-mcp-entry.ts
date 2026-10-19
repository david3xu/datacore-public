// Routes AGY MCP startup to the dispatched worker role or the existing operator entrypoint.
import { mcpToolBundlesForDatacoreRoleAgent } from "@datacore/runtime-contracts/role-skills";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { runHostedMcpBridge } from "./hosted-mcp-bridge";
import { requireCatalogWorkerModel } from "./workers/cli-resolver";

export function agyWorkerMcpArgs(env: NodeJS.ProcessEnv): readonly string[] | null {
  const agent = env.DATACORE_AGENT_ID?.trim();
  if (!agent) return null;
  if (!agent.startsWith("agy@") && !agent.startsWith("agy-review@")) {
    throw new Error("AGY MCP received a non-AGY dispatched identity.");
  }
  requireCatalogWorkerModel(agent, "agy", "AgY");
  const bundle = mcpToolBundlesForDatacoreRoleAgent(agent)?.[0];
  if (bundle !== "implementation_worker" && bundle !== "review_worker") {
    throw new Error("AGY dispatched identity has no worker MCP bundle.");
  }
  if (!env.DATACORE_RUNTIME_URL?.trim() || !env.DATACORE_RUNTIME_BEARER_TOKEN?.trim()) {
    throw new Error("AGY worker MCP requires the inherited Runtime URL and bearer token.");
  }
  return [`--agent-id=${agent}`, `--tool-bundle=${bundle}`];
}

async function main(): Promise<number> {
  const args = agyWorkerMcpArgs(process.env);
  if (args) return await runHostedMcpBridge(args, process.env);
  const operatorEntry = process.argv[2];
  if (!operatorEntry) throw new Error("AGY operator MCP entrypoint is required outside worker dispatch.");
  return await Bun.spawn([operatorEntry, ...process.argv.slice(3)], { stdin: "inherit", stdout: "inherit", stderr: "inherit" }).exited;
}

if (import.meta.main) {
  try { process.exit(await main()); }
  catch (error) { console.error(`datacore-agy-mcp: ${errorMessage(error)}`); process.exit(1); }
}
