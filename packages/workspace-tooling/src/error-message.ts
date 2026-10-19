// Convert unknown thrown values into message text for operator-facing errors.
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function errorMessageOrFallback(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}
