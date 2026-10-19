import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, resolve } from "node:path";

import { validate as isUuid } from "uuid";
import { readOptionalString as trimmedString } from "@datacore/lifecycle-vocabulary";
import { isPlainJsonObject as isPlainObject } from "@datacore/runtime-contracts/json";

export interface LegacyImportQuarantineEntry {
  readonly file: string;
  readonly ordinal: number;
  readonly reason: string;
  readonly raw: unknown;
}

interface InputRef {
  readonly file: string;
  readonly ordinal: number;
}

export interface ParsedLegacyRecord {
  readonly content: string;
  readonly context?: Record<string, unknown>;
  readonly eventId: string;
  readonly input: InputRef;
  readonly project?: string;
  readonly raw: unknown;
  readonly rawSource: string;
  readonly rawTimestamp: string;
  readonly rawType: string;
  readonly source: string;
  readonly timestamp: string;
}

const SOURCE_ALIASES = new Map<string, string>([
  ["claude.ai", "claude-desktop"],
  ["codex-session", "codex"],
]);

function normalizeSource(rawSource: string): string {
  return SOURCE_ALIASES.get(rawSource) ?? rawSource;
}

export function appendQuarantine(
  quarantined: LegacyImportQuarantineEntry[],
  input: InputRef,
  reason: string,
  raw: unknown,
): void {
  quarantined.push({
    file: input.file,
    ordinal: input.ordinal,
    raw,
    reason,
  });
}

function collectInputFiles(inputPaths: readonly string[]): string[] {
  const files = new Set<string>();

  for (const inputPath of inputPaths) {
    const resolved = resolve(inputPath);
    const stats = statSync(resolved);
    if (stats.isDirectory()) {
      for (const entry of readdirSync(resolved)) {
        const full = resolve(resolved, entry);
        if (!statSync(full).isFile()) {
          continue;
        }

        const extension = extname(full).toLowerCase();
        if (extension === ".json" || extension === ".jsonl") {
          files.add(full);
        }
      }
      continue;
    }

    files.add(resolved);
  }

  return [...files].sort((left, right) => left.localeCompare(right));
}

export function loadRawRecords(
  inputPaths: readonly string[],
  quarantined: LegacyImportQuarantineEntry[],
): { readonly filesRead: number; readonly records: Array<{ input: InputRef; raw: unknown }> } {
  const files = collectInputFiles(inputPaths);
  const records: Array<{ input: InputRef; raw: unknown }> = [];

  for (const file of files) {
    const extension = extname(file).toLowerCase();
    const content = readFileSync(file, "utf8");

    if (extension === ".jsonl") {
      const lines = content.split("\n");
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index]?.trim();
        if (!line) {
          continue;
        }

        try {
          const parsed: unknown = JSON.parse(line);
          records.push({
            input: { file, ordinal: index + 1 },
            raw: parsed,
          });
        } catch {
          appendQuarantine(quarantined, { file, ordinal: index + 1 }, "invalid_json", line);
        }
      }
      continue;
    }

    try {
      const parsed: unknown = JSON.parse(content);
      if (Array.isArray(parsed)) {
        parsed.forEach((raw, index) => {
          records.push({
            input: { file, ordinal: index + 1 },
            raw,
          });
        });
        continue;
      }

      if (isPlainObject(parsed) && Array.isArray(parsed.events)) {
        parsed.events.forEach((raw, index) => {
          records.push({
            input: { file, ordinal: index + 1 },
            raw,
          });
        });
        continue;
      }

      records.push({
        input: { file, ordinal: 1 },
        raw: parsed,
      });
    } catch {
      appendQuarantine(quarantined, { file, ordinal: 1 }, "invalid_json", content);
    }
  }

  return {
    filesRead: files.length,
    records,
  };
}

export function normalizeRecord(
  input: InputRef,
  raw: unknown,
): ParsedLegacyRecord | { readonly reason: string } {
  if (!isPlainObject(raw)) {
    return { reason: "record_not_object" };
  }

  const rawSource = trimmedString(raw.source) ?? trimmedString(raw._source);
  if (!rawSource) {
    return { reason: "missing_source" };
  }

  const rawType = trimmedString(raw.type);
  if (!rawType) {
    return { reason: "missing_type" };
  }

  const content = trimmedString(raw.content);
  if (!content) {
    return { reason: "missing_content" };
  }

  const eventId =
    trimmedString(raw._event_id) ??
    trimmedString(raw.event_id) ??
    trimmedString(raw.eventId);
  if (!eventId || !isUuid(eventId)) {
    return { reason: "invalid_event_id" };
  }

  const rawTimestamp =
    trimmedString(raw._timestamp) ??
    trimmedString(raw.timestamp);
  if (!rawTimestamp) {
    return { reason: "missing_timestamp" };
  }

  const parsedTimestamp = Date.parse(rawTimestamp);
  if (Number.isNaN(parsedTimestamp)) {
    return { reason: "invalid_timestamp" };
  }

  return {
    content,
    context: isPlainObject(raw.context) ? raw.context : undefined,
    eventId,
    input,
    project: trimmedString(raw.project),
    raw,
    rawSource,
    rawTimestamp,
    rawType,
    source: normalizeSource(rawSource),
    timestamp: new Date(parsedTimestamp).toISOString(),
  };
}
