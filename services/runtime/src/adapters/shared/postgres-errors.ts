// Format database adapter failures consistently for callers.
export function databaseMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }

  return "unknown database error";
}
