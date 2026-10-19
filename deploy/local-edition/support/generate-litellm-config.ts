import { main } from "@datacore/observability/generate-litellm-config";

// Thin shim kept for the bundle build inventory (build.ts SUPPORT_FILES) and
// the support/generate-litellm-config.js artifact that install-datacore-local
// imports by path. Implementation lives in @datacore/observability
// (decision 019ebb26-fcb8). Re-exports writeLitellmConfig/writeLitellmEnv so
// install-datacore-local's `./generate-litellm-config` import resolves here.
export * from "@datacore/observability/generate-litellm-config";

if (import.meta.main) {
  process.exit(await main());
}
