import { main } from "@datacore/observability/litellm-cost-middleware";

// Thin shim kept for the bundle build inventory and the
// support/litellm-cost-middleware.js artifact that start-cost-middleware
// spawns by path. Implementation lives in @datacore/observability
// (decision 019ebb26-fcb8, diagnostic audit T7).
export * from "@datacore/observability/litellm-cost-middleware";

if (import.meta.main) {
  process.exit(await main());
}
