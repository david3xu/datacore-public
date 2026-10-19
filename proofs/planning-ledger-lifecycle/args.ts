import type { SummaryOptions } from "./types";

export function parseSummaryArgs(argv: readonly string[]): SummaryOptions {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!key?.startsWith("--")) {
      throw new Error(`Unexpected argument: ${key ?? ""}`);
    }
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`${key} requires a value`);
    }
    values.set(key, value);
    index += 1;
  }

  const summaryPath = values.get("--summary");
  if (!summaryPath) {
    throw new Error("--summary is required");
  }

  return { summaryPath };
}
