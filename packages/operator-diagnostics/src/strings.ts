export function stringOrEmpty(value: unknown): string {
  return String(value ?? "");
}

export function replaceUnsafeFilenameCharacters(value: string): string {
  return value.replace(/[^A-Za-z0-9_.-]+/gu, "_");
}

export function safeSlug(value: string): string {
  return replaceUnsafeFilenameCharacters(value).replace(/^_+|_+$/g, "") || "gate";
}
