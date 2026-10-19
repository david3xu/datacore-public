// Generic stdio<->HTTP MCP JSON-RPC proxy moved out of the deploy bundle into
// shared infra tooling (decision 019ebb26-fcb8). Implementation:
// ./src/mcp-stdio-http-proxy/index.ts.
export { runStdioHttpMcpProxy } from "./src/mcp-stdio-http-proxy/index.ts";
