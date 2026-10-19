#!/usr/bin/env bun
/**
 * DCP-OBS-2-row-1 proof: the *Why Now* row 1 silent failure becomes a
 * structured `dispatch_preflight` field on `wake_worker` and a structured
 * row attribute on the `datacore-status --json` projection.
 */

import { dispatchCommand } from "./command-dispatch";
import { handleRunCommand } from "./run-command";

const usage =
  "Usage: proof.ts run --runtime-url <mcp-url> --token <token> --datacore-home <path> --status-script <path-to-datacore-status.ts> [--project <p>] [--source <agent>] [--matching-assigned-to <agent>] [--non-matching-assigned-to <agent>]";

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const [command, ...rest] = argv;
  try {
    const result = await dispatchCommand([handleRunCommand], command, rest);
    if (result !== undefined) return result;
    console.error(usage);
    return 2;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (import.meta.main) {
  process.exit(await main());
}
