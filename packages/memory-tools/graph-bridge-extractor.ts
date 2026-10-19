import { main } from "./src/graph/bridge-cli.ts";

export { main };

if (import.meta.main) {
  process.exit(await main());
}
