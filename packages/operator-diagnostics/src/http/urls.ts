// Builds the Runtime base, MCP, and readiness URLs used by operator tools.
import { RUNTIME_MCP_PATH } from "@datacore/runtime-contracts/runtime-mcp";
import { RUNTIME_READY_PATH } from "@datacore/runtime-contracts/runtime-http-paths";
import { resolveServiceBaseUrlFromEnv } from "../service-endpoints.ts";

export function stripTrailingSlashes(value: string): string {
  return value.replace(/\/+$/u, "");
}

export function normalizeRuntimeBaseUrl(value: string): string {
  const stripped = stripTrailingSlashes(value);
  return stripped.endsWith(RUNTIME_MCP_PATH) ? stripped.slice(0, -RUNTIME_MCP_PATH.length) : stripped;
}

export function runtimeBaseUrlFromMcpUrl(mcpUrl: string): string {
  const parsed = new URL(mcpUrl);
  if (parsed.pathname.endsWith(RUNTIME_MCP_PATH)) {
    parsed.pathname = parsed.pathname.slice(0, -RUNTIME_MCP_PATH.length);
  }
  parsed.pathname = stripTrailingSlashes(parsed.pathname);
  parsed.search = "";
  parsed.hash = "";
  return stripTrailingSlashes(parsed.toString());
}

export function runtimeMcpUrlForBaseUrl(baseUrl: string): string {
  return `${normalizeRuntimeBaseUrl(baseUrl)}${RUNTIME_MCP_PATH}`;
}

export function readyUrlForBaseUrl(baseUrl: string): string {
  return `${stripTrailingSlashes(baseUrl)}${RUNTIME_READY_PATH}`;
}

export function resolveRuntimeBaseUrlFromEnv(env: NodeJS.ProcessEnv): string {
  const baseUrl = resolveServiceBaseUrlFromEnv(env, ["DATACORE_RUNTIME_URL", "DATACORE_HTTP_BASE_URL"], "DATACORE_HTTP_PORT");
  if (!baseUrl) throw new Error("DATACORE_RUNTIME_URL or DATACORE_HTTP_BASE_URL or DATACORE_HTTP_PORT must be set explicitly.");
  return normalizeRuntimeBaseUrl(baseUrl);
}
