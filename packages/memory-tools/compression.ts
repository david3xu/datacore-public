import { main } from "./src/compression/index.ts";

export { main };

if (import.meta.main) {
  process.exit(await main());
}
