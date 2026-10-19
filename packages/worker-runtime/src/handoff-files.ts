import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join as joinPath } from "node:path";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { createComponentLogger } from "@datacore/workspace-tooling/structured-log";
import { parseUsageRecordValue } from "./handoff-usage.ts";

import type {
  HandoffStructuredEntry,
  HandoffStructuredSummary,
  HandoffTriggerEvent,
} from "./handoff-types.ts";

const log = createComponentLogger("handoff-orchestrator");

function readJsonFile(filePath: string): unknown | undefined {
  try {
    if (!existsSync(filePath)) return undefined;
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return undefined;
  }
}

/**
 * Returns the absolute path the orchestrator will write a triggered
 * handoff record to (or null when no handoffOutputDir is configured).
 * Pure helper, exported for tests and for the receiver side that
 * polls for handoff files.
 */
export function handoffFilePathFor(
  handoffOutputDir: string | null,
  workerSessionId: string,
): string | null {
  if (!handoffOutputDir || workerSessionId.length === 0) return null;
  // Sanitize the session id for filesystem use (no slashes / dots
  // traversing parent dirs). Worker session ids are caller-supplied
  // so they cannot be trusted as path fragments without scrubbing.
  const safe = workerSessionId.replace(/[^A-Za-z0-9._-]/g, "_");
  return joinPath(handoffOutputDir, `${safe}.handoff.json`);
}

/**
 * Defensive parser for the Gap-7 structured_summary field on handoff
 * files. Returns null for anything that is not an object; each of the
 * four arrays is independently coerced (invalid entries dropped,
 * missing arrays default to empty) so one malformed entry never
 * discards the rest. Exported for tests.
 */
export function parseStructuredSummary(value: unknown): HandoffStructuredSummary | null {
  if (!isJsonObject(value)) return null;
  const coerce = (raw: unknown): readonly HandoffStructuredEntry[] => {
    if (!Array.isArray(raw)) return [];
    const entries: HandoffStructuredEntry[] = [];
    for (const item of raw) {
      if (!isJsonObject(item)) continue;
      const text = item.text;
      if (typeof text !== "string" || text.length === 0) continue;
      const eventId = item.event_id;
      entries.push({
        text,
        ...(typeof eventId === "string" && eventId.length > 0 ? { event_id: eventId } : {}),
      });
    }
    return entries;
  };
  return {
    decisions_made: coerce(value.decisions_made),
    files_touched: coerce(value.files_touched),
    open_questions: coerce(value.open_questions),
    next_steps: coerce(value.next_steps),
  };
}

/**
 * Gap 7 consumer helper: render narrative + structured handoff content
 * for injection into a successor model request. Returns null when there
 * is no non-empty content to inject.
 */
export function formatHandoffInjectionText(input: {
  readonly structuredSummary?: HandoffStructuredSummary | null;
  readonly summary?: string | null;
}): string | null {
  const blocks: string[] = [];
  const narrative = typeof input.summary === "string" ? input.summary.trim() : "";
  if (narrative.length > 0) {
    blocks.push(narrative);
  }

  const structured = input.structuredSummary;
  if (structured) {
    const sections: readonly (readonly [string, readonly HandoffStructuredEntry[]])[] = [
      ["Decisions made", structured.decisions_made],
      ["Files touched", structured.files_touched],
      ["Open questions", structured.open_questions],
      ["Next steps", structured.next_steps],
    ];
    const structuredLines: string[] = [];
    for (const [title, entries] of sections) {
      if (entries.length === 0) continue;
      structuredLines.push(`${title}:`);
      for (const item of entries) {
        const provenance =
          typeof item.event_id === "string" && item.event_id.length > 0
            ? ` (event ${item.event_id})`
            : "";
        structuredLines.push(`- ${item.text}${provenance}`);
      }
    }
    if (structuredLines.length > 0) {
      blocks.push(["Structured handoff:", ...structuredLines].join("\n"));
    }
  }

  if (blocks.length === 0) return null;
  return blocks.join("\n\n");
}

/**
 * Reads a handoff file written by the orchestrator. Returns the
 * parsed HandoffTriggerEvent on success, null when the file does
 * not exist or is malformed. The dispatch loop on the receiver
 * side calls this to learn what summary to embed when restarting
 * a worker.
 */
export function readHandoffFile(path: string): HandoffTriggerEvent | null {
  const parsed = readJsonFile(path);
  if (!isJsonObject(parsed)) return null;
  // Defensive shape check — the file format is a stable contract,
  // but malformed files (partial writes, manual edits) shouldn't
  // crash the dispatch loop.
  const wsid = parsed.workerSessionId;
  const cum = parsed.cumulativeTokens;
  const thr = parsed.thresholdTokens;
  const ta = parsed.triggeredAt;
  const crossingRecord = parseUsageRecordValue(parsed.crossingRecord);
  if (
    typeof wsid !== "string" ||
    typeof cum !== "number" ||
    typeof thr !== "number" ||
    typeof ta !== "number" ||
    crossingRecord === null
  ) {
    return null;
  }
  // P1-3 summary + Gap-7 structured_summary both round-trip when
  // present; absence keeps the key off the returned object so
  // pre-existing readers see no shape change.
  const summary = typeof parsed.summary === "string" ? parsed.summary : null;
  const structuredSummary = parseStructuredSummary(parsed.structured_summary);
  return {
    workerSessionId: wsid,
    cumulativeTokens: cum,
    thresholdTokens: thr,
    triggeredAt: ta,
    crossingRecord,
    ...(typeof parsed.summary === "string" || parsed.summary === null ? { summary } : {}),
    ...(structuredSummary !== null ? { structured_summary: structuredSummary } : {}),
  };
}

/**
 * Loads the persisted triggered-session set from disk. Returns an
 * empty set when the file is missing, unreadable, or malformed —
 * orchestrator startup must NEVER crash on bad/empty state file.
 * The file format is a JSON array of worker_session_id strings;
 * unrecognized entries (non-strings, empties) are silently dropped.
 * Exported for tests.
 */
export function loadTriggeredFromDisk(statePath: string | null): Set<string> {
  if (!statePath) return new Set();
  const parsed = readJsonFile(statePath);
  if (!Array.isArray(parsed)) return new Set();
  const result = new Set<string>();
  for (const item of parsed) {
    if (typeof item === "string" && item.length > 0) result.add(item);
  }
  return result;
}

/**
 * Atomically persists the triggered-session set to disk. Writes to
 * statePath + ".tmp" then renames onto statePath — rename is atomic
 * on POSIX filesystems so the file is never in a half-written state
 * visible to a concurrent read. Creates parent dir if missing.
 * Failures surface to stderr but are non-fatal — the orchestrator
 * continues running with the in-memory set; only the on-restart
 * recovery degrades.
 * Exported for tests.
 */
export function persistTriggeredToDisk(
  statePath: string | null,
  triggered: ReadonlySet<string>,
): boolean {
  if (!statePath) return false;
  try {
    const parent = dirname(statePath);
    if (!existsSync(parent)) {
      mkdirSync(parent, { recursive: true });
    }
    const tmpPath = `${statePath}.tmp`;
    const payload = JSON.stringify(Array.from(triggered));
    writeFileSync(tmpPath, payload);
    renameSync(tmpPath, statePath);
    return true;
  } catch (e) {
    const msg = errorMessage(e);
    log.error("state_persist_failed", { detail: msg });
    return false;
  }
}
