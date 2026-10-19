import { main } from "./src/graph/typescript-cli.ts";

export { main };

if (import.meta.main) {
  process.exit(await main());
}
