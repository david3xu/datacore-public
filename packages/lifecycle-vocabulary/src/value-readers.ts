// Lenient shared value readers. Absent/malformed input degrades to undefined /
// empty rather than throwing. Strict request-validation readers live in
// service HTTP/MCP layers and must not be merged here (diagnostic audit
// 2026-06-12, decision 019ebb42-c69c).

export function isObjectRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function readOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = value.trim();
  return normalized.length > 0 ? normalized : undefined;
}

export function readOptionalStringArray(value: unknown): readonly string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((entry) => readOptionalString(entry))
    .filter((entry): entry is string => entry !== undefined);
}

export function readPositiveInteger(value: string): number | undefined {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export function readPositiveNumber(value: string): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export function readContextString(
  context: Readonly<Record<string, unknown>> | undefined,
  key: string,
): string | undefined {
  return readOptionalString(context?.[key]);
}
