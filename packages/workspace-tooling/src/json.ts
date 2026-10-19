export function prettyJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

export function arrayOrEmpty(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}
