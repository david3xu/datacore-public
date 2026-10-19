import { main } from "./src/mcp-launcher-probe.ts";

// Keep the package boundary focused on the command used by the Local Edition
// bundle shim; probe helpers are implementation details.
export { main };

if (import.meta.main) process.exit(await main());
