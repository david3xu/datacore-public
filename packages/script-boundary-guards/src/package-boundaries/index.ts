#!/usr/bin/env bun
import { main } from "./cli";

export { main };

if (import.meta.main) {
  process.exit(main(process.argv.slice(2)));
}
