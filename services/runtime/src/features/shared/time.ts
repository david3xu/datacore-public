// Shared time calculations for Runtime feature services.
const MILLISECONDS_PER_SECOND = 1000;

export function isParseableTimestamp(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

export function storedAgeSeconds(storedAt: string, nowMs: number): number {
  const storedMs = Date.parse(storedAt);
  if (Number.isNaN(storedMs)) {
    return 0;
  }

  return Math.max(0, Math.floor((nowMs - storedMs) / MILLISECONDS_PER_SECOND));
}
