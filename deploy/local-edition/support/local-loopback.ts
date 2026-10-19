import { RUNTIME_MCP_PATH } from "@datacore/runtime-contracts/runtime-mcp";
import { buildLocalHttpBaseUrl } from "@datacore/workspace-tooling/loopback";

export { LOCAL_LOOPBACK_HOST, buildLocalHttpBaseUrl, buildLocalReadyUrl } from "@datacore/workspace-tooling/loopback";

export function buildLocalRuntimeMcpUrl(port: string): string {
  return `${buildLocalHttpBaseUrl(port)}${RUNTIME_MCP_PATH}`;
}
