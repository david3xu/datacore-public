import { TASK_PHASES } from "@datacore/lifecycle-vocabulary";

export const MEMORY_EVENT_TYPES: ReadonlySet<string> = new Set([
  "conversation",
  "session_briefing",
  "note",
  "lesson",
  "decision",
]);
export const MEMORY_KINDS: ReadonlySet<string> = new Set([
  "observation",
  "conversation_summary",
  "session_briefing",
  "lesson",
  "decision",
  "manual_note",
]);
export const PHASES: ReadonlySet<string> = new Set(TASK_PHASES);
export const COMPRESSION_SOURCES: ReadonlySet<string> = new Set(["manual", "worker", "adapter", "import"]);
export const REDACTION_STATES: ReadonlySet<string> = new Set(["raw", "redacted", "no_sensitive_content", "unknown"]);
export const NON_RAW_REDACTION_STATES: ReadonlySet<string> = new Set(
  [...REDACTION_STATES].filter((state) => state !== "raw"),
);

export function ensureAllowed(name: string, value: string | undefined, allowed: ReadonlySet<string>): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!allowed.has(value)) {
    throw new Error(`${name} must be one of: ${[...allowed].sort().join(", ")}.`);
  }
  return value;
}
