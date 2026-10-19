#!/usr/bin/env bun
export { main } from "@datacore/memory-tools/compression";

import { main } from "@datacore/memory-tools/compression";

if (import.meta.main) {
  process.exit(await main());
}
