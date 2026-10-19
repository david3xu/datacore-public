import { parseIntegerValue } from "../cli-args.ts";
import { parseTrueBoolean, requireValue } from "@datacore/workspace-tooling/cli-args";

export function parseCliOptions(
  argv: readonly string[],
  valueOptions: readonly string[],
  booleanOptions: readonly string[],
  stopOnFlag?: string,
): { readonly values: Record<string, string>; readonly flags: ReadonlySet<string> } {
  const values: Record<string, string> = {};
  const flags = new Set<string>();
  const valueOptionNames = new Set(valueOptions);
  const booleanOptionNames = new Set(booleanOptions);

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (booleanOptionNames.has(arg)) {
      flags.add(arg);
      if (arg === stopOnFlag) return { values, flags };
      continue;
    }
    if (!valueOptionNames.has(arg)) throw new Error(`Unknown option: ${arg}`);
    values[arg] = requireValue(argv, index);
    index += 1;
  }

  return { values, flags };
}

export function booleanArg(value: string | undefined): boolean {
  return parseTrueBoolean(value);
}

export function integerArg(value: string | undefined): number {
  const parsed = parseIntegerValue(value);
  if (parsed === undefined) throw new Error(`Expected integer, got ${JSON.stringify(value)}`);
  return parsed;
}
