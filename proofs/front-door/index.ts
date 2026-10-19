#!/usr/bin/env bun
import { handleAssertionCommand } from "./assertion-commands";
import { dispatchCommand } from "./command-dispatch";
import { handleMatcherCommand } from "./matcher-commands";
import { handleUtilityCommand } from "./utility-commands";

const usage = "Usage: helpers.ts <allocate-ports|prepare-proof-env|update-env|extract-json-field|payload|mcp-*|seed-task-http|assert-*|matches-*|write-*> [options]";

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const [command, ...rest] = argv;
  try {
    const result = await dispatchCommand([handleUtilityCommand, handleAssertionCommand, handleMatcherCommand], command, rest);
    if (result !== undefined) return result;
    console.error(usage);
    return 2;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
