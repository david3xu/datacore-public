import { main } from "./src/generate-litellm-config.ts";

// Thin barrel: implementation lives in ./src/generate-litellm-config.ts.
// Re-exported so the deploy bundle shim
// (deploy/local-edition/support/generate-litellm-config.ts) and install-time
// callers import via @datacore/observability/generate-litellm-config.
// Implementation moved out of the deploy bundle (decision 019ebb26-fcb8).
export * from "./src/generate-litellm-config.ts";

if (import.meta.main) {
  process.exit(await main());
}
