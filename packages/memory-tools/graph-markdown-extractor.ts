import { main } from "./src/graph/markdown-cli.ts";

export { main };

if (import.meta.main) {
  process.exit(await main());
}
