import { main } from "./src/litellm-cost-middleware.ts";

export * from "./src/litellm-cost-middleware.ts";

if (import.meta.main) {
  process.exit(await main());
}
