function optionValue(
  argv: readonly string[],
  index: number,
  allowOptionLikeValue: boolean,
  errorMessage?: string,
): string {
  const value = argv[index + 1];
  if (!value || (!allowOptionLikeValue && value.startsWith("--"))) {
    throw new Error(errorMessage ?? `${argv[index]} requires a value`);
  }
  return value;
}

export function requireValue(
  argv: readonly string[],
  index: number,
  errorMessage?: string,
): string {
  return optionValue(argv, index, false, errorMessage);
}

export interface ParseOptionEntriesOptions {
  readonly allowOptionLikeValue?: boolean;
  readonly skipNonOptions?: boolean;
  readonly separatorBehavior?: "error" | "rest" | "option";
}

export interface ParsedOptionEntries {
  readonly values: Record<string, string>;
  readonly rest: string[];
}

export function parseOptionEntries(
  argv: readonly string[],
  options: ParseOptionEntriesOptions = {},
): ParsedOptionEntries {
  const values: Record<string, string> = {};
  const separatorBehavior = options.separatorBehavior ?? "error";

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--" && separatorBehavior !== "option") {
      if (separatorBehavior === "rest") return { values, rest: argv.slice(index + 1) };
      throw new Error(`Unexpected argument: ${arg}`);
    }
    if (!arg.startsWith("--")) {
      if (options.skipNonOptions) continue;
      throw new Error(`Unexpected argument: ${arg}`);
    }
    values[arg] = optionValue(argv, index, options.allowOptionLikeValue === true);
    index += 1;
  }

  return { values, rest: [] };
}

export function parseTrueBoolean(value: string | undefined): boolean {
  return value === "1" || value === "true";
}

export function parseOptionMap(argv: readonly string[]): Map<string, string> {
  const options = new Map<string, string>();
  for (let index = 0; index < argv.length;) {
    const flag = argv[index];
    if (!flag?.startsWith("--")) {
      throw new Error(`Expected option, got: ${flag ?? ""}`);
    }
    options.set(flag, requireValue(argv, index));
    index += 2;
  }
  return options;
}

export function requireOption(options: Map<string, string>, flag: string): string {
  const value = options.get(flag);
  if (!value) throw new Error(`${flag} is required`);
  return value;
}
