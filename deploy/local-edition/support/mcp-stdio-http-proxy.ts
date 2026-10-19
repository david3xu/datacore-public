// Thin shim: the generic stdio<->HTTP MCP proxy lives in
// @datacore/workspace-tooling/mcp-stdio-http-proxy (decision 019ebb26-fcb8).
// claude-desktop-datacore-mcp and datacore-local-mcp-bridge import it through here.
export { runStdioHttpMcpProxy } from "@datacore/workspace-tooling/mcp-stdio-http-proxy";
