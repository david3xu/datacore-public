import { parseArgs as parseCliArgs } from "../shared/cli.ts";

export function parseArgs(argv: readonly string[]): Record<string, string> {
  return parseCliArgs(argv);
}
