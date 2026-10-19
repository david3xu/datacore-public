import { RUNTIME_MCP_PATH } from "@datacore/runtime-contracts/runtime-mcp";

export function normalizeRuntimeUrl(value: string): string {
  const parsed = new URL(value.trim());
  let path = parsed.pathname.replace(/\/+$/, "");
  if (path.endsWith(RUNTIME_MCP_PATH)) {
    path = path.slice(0, -RUNTIME_MCP_PATH.length);
  }
  parsed.pathname = path;
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString().replace(/\/$/, "");
}
