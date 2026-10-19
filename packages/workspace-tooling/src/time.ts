/** Formats an ISO timestamp without millisecond precision. */
export function formatIsoTimestampSeconds(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/u, "Z");
}

export function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export function abortSignalForTimeout(timeoutMs: number | undefined): AbortSignal | undefined {
  return timeoutMs && timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined;
}
