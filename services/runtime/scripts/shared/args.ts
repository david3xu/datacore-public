export function parseArgs(argv: readonly string[]): Map<string, string[]> {
  const options = new Map<string, string[]>();

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (typeof token !== "string" || !token.startsWith("--")) {
      continue;
    }

    const normalized = token.slice(2);
    const [key, inlineValue] = normalized.split("=", 2);
    if (!key) {
      continue;
    }

    const values = options.get(key) ?? [];
    if (typeof inlineValue === "string") {
      values.push(inlineValue);
      options.set(key, values);
      continue;
    }

    const next = argv[index + 1];
    if (typeof next === "string" && !next.startsWith("--")) {
      values.push(next);
      options.set(key, values);
      index += 1;
      continue;
    }

    values.push("true");
    options.set(key, values);
  }

  return options;
}

export function requiredMulti(options: Map<string, string[]>, key: string): string[] {
  const values = options.get(key)?.map((value) => value.trim()).filter((value) => value.length > 0);
  if (!values || values.length === 0) {
    throw new Error(`--${key} is required.`);
  }
  return values;
}

export function requiredSingle(options: Map<string, string[]>, key: string): string {
  return requiredMulti(options, key)[0] ?? "";
}

export function optionalSingle(options: Map<string, string[]>, key: string): string | undefined {
  const value = options.get(key)?.[0]?.trim();
  return value ? value : undefined;
}
