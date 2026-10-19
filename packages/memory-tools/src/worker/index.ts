#!/usr/bin/env bun
import { main } from "./main.ts";

export { main };

if (import.meta.main) {
  process.exit(await main());
}
