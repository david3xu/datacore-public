import { main } from "@datacore/operator-diagnostics/mcp-launcher-probe";

// Thin shim kept for the bundle build inventory (build.ts SUPPORT_FILES) and the
// support/mcp-launcher-probe.js artifact that status-datacore-local spawns by path.
// Implementation — a generic MCP launcher readiness probe — lives in
// @datacore/operator-diagnostics (decision 019ebb26-fcb8).
export { main };

if (import.meta.main) process.exit(await main());
