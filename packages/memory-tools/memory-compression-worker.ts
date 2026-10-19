import { main } from "./src/worker/index.ts";

export { main };

if (import.meta.main) {
  process.exit(await main());
}
