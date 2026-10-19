#!/usr/bin/env bun
export { main } from "./main";

import { main } from "./main";

if (import.meta.main) {
  process.exit(await main());
}
