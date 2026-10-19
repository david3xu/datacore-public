#!/usr/bin/env bun
export { main } from "@datacore/memory-tools/capture";

import { main } from "@datacore/memory-tools/capture";

if (import.meta.main) {
  process.exit(await main());
}
