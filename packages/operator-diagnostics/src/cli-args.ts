import { parseOptionEntries } from "@datacore/workspace-tooling/cli-args";

type KeyValueArgs = Record<string, string>;

export function parseIntegerValue(value: string | undefined): number | undefined {
  const normalized = value?.trim();
  if (!normalized) return undefined;
  const parsed = Number(normalized);
  return Number.isInteger(parsed) ? parsed : undefined;
}

export function parsePositiveIntegerValue(
  value: string | undefined,
  option: string,
): number {
  const parsed = parseIntegerValue(value);
  if (parsed === undefined || parsed <= 0) {
    throw new Error(`${option} must be a positive integer.`);
  }
  return parsed;
}

export function parseOptionValues(argv: readonly string[]): KeyValueArgs {
  return parseOptionEntries(argv, {
    skipNonOptions: true,
    separatorBehavior: "option",
  }).values;
}

export function parseKeyValueArgs(argv: readonly string[]): KeyValueArgs {
  return parseOptionEntries(argv).values;
}

export function parseKeyValueArgsWithRest(
  argv: readonly string[],
): { values: KeyValueArgs; rest: string[] } {
  return parseOptionEntries(argv, { separatorBehavior: "rest" });
}
