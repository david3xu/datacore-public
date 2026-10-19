import { join } from "node:path";

export const DEFAULT_LOCAL_MCP_SERVER_NAME = "datacore";

export const GENERATED_DIR_RELATIVE = "generated";
export const CLIENT_TOKENS_ENV_RELATIVE = "generated/client-tokens.env";
export const COORDINATOR_ENV_RELATIVE = "generated/coordinator.env";
export const GATEWAY_ENV_RELATIVE = "generated/gateway.env";
export const AZURE_CLI_ENV_RELATIVE = "generated/azure-cli.env";
export const AZURE_WORKER_REGISTRY_RELATIVE =
  "generated/azure-worker-registry.json";

export function buildBundlePath(bundleDir: string, relativePath: string): string {
  return join(bundleDir, relativePath);
}
