import { main } from "./src/capture/index.ts";

export { main };

if (import.meta.main) {
  process.exit(await main());
}
