import { readOptionalString } from "@datacore/lifecycle-vocabulary";

export function readStrictStringList(
  value: unknown,
  errorMessage: string,
): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) throw new Error(errorMessage);

  const items: string[] = [];
  for (const entry of value) {
    const item = readOptionalString(entry);
    if (!item) throw new Error(errorMessage);
    items.push(item);
  }
  return items;
}
