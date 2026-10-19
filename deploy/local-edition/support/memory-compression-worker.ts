#!/usr/bin/env bun
export { main } from "@datacore/memory-tools/memory-compression-worker";

import { main } from "@datacore/memory-tools/memory-compression-worker";

if (import.meta.main) {
  process.exit(await main());
}
