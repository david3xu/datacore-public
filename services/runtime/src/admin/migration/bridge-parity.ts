import { readFileSync } from "node:fs";
import { extname } from "node:path";

import type { EventContext, StoredEvent } from "../../platform/events/envelope.js";
import { isPlainJsonObject as isPlainObject } from "@datacore/runtime-contracts/json";
import { readOptionalString } from "@datacore/lifecycle-vocabulary";
import {
  translateLegacySnapshot,
  type TranslatedLegacyEvent,
} from "./legacy-import.js";

interface RuntimeSnapshotReport {
  readonly events: readonly StoredEvent[];
}

interface BridgeParityDiff {
  readonly count: number;
  readonly digest: string;
  readonly example: ComparableEvent;
}

interface BridgeParityReport {
  readonly legacyOnly: readonly BridgeParityDiff[];
  readonly legacyQuarantineCount: number;
  readonly legacyTranslatedCount: number;
  readonly matchedDigests: number;
  readonly runtimeOnly: readonly BridgeParityDiff[];
  readonly runtimeReadCount: number;
  readonly status: "drift" | "ok";
}

interface ComparableEvent {
  readonly content: string;
  readonly context?: Record<string, unknown>;
  readonly project: string;
  readonly source: string;
  readonly type: string;
}

function normalizeScalar(value: unknown): unknown {
  if (typeof value === "string") {
    return readOptionalString(value);
  }

  if (Array.isArray(value)) {
    return value
      .map((entry) => normalizeScalar(entry))
      .filter((entry) => entry !== undefined);
  }

  if (isPlainObject(value)) {
    return normalizeContext(value);
  }

  return value;
}

function normalizeContext(
  context: EventContext | Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!isPlainObject(context)) {
    return undefined;
  }

  const normalized: Record<string, unknown> = {};
  for (const [key, rawValue] of Object.entries(context)) {
    if (
      key === "import_meta" ||
      key === "legacy_tool" ||
      key === "legacy_type" ||
      key === "project"
    ) {
      continue;
    }

    const value = normalizeScalar(rawValue);
    if (value !== undefined) {
      normalized[key] = value;
    }
  }

  return Object.keys(normalized).length > 0 ? normalized : undefined;
}

function toComparableEvent(event: {
  readonly content: string;
  readonly context?: EventContext;
  readonly project: string;
  readonly source: string;
  readonly type: string;
}): ComparableEvent {
  return {
    content: event.content.trim(),
    context: normalizeContext(event.context),
    project: event.project.trim(),
    source: event.source.trim(),
    type: event.type.trim(),
  };
}

function digestComparableEvent(event: ComparableEvent): string {
  return JSON.stringify(event);
}

function readJsonFile(path: string): unknown {
  const raw = readFileSync(path, "utf8");

  if (extname(path).toLowerCase() === ".jsonl") {
    const events: unknown[] = [];
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (trimmed) events.push(JSON.parse(trimmed));
    }
    return events;
  }

  return JSON.parse(raw);
}

function readRuntimeSnapshot(paths: readonly string[]): RuntimeSnapshotReport {
  const events: StoredEvent[] = [];

  for (const path of paths) {
    const parsed = readJsonFile(path);
    const batch = Array.isArray(parsed)
      ? parsed
      : isPlainObject(parsed) && Array.isArray(parsed.events)
        ? parsed.events
        : [parsed];

    for (const event of batch) {
      if (!isPlainObject(event)) {
        continue;
      }

      const content = event.content;
      const project = event.project;
      const source = event.source;
      const type = event.type;

      if (
        typeof content !== "string" ||
        typeof project !== "string" ||
        typeof source !== "string" ||
        typeof type !== "string"
      ) {
        continue;
      }

      events.push({
        content,
        context: isPlainObject(event.context) ? event.context : undefined,
        eventId:
          typeof event.event_id === "string"
            ? event.event_id
            : typeof event.eventId === "string"
              ? event.eventId
              : "runtime-snapshot",
        project,
        source,
        timestamp:
          typeof event.timestamp === "string"
            ? event.timestamp
            : new Date(0).toISOString(),
        type,
      });
    }
  }

  return { events };
}

function countByDigest(
  events: readonly ComparableEvent[],
): Map<string, { count: number; example: ComparableEvent }> {
  const counts = new Map<string, { count: number; example: ComparableEvent }>();

  for (const event of events) {
    const digest = digestComparableEvent(event);
    const existing = counts.get(digest);
    if (existing) {
      existing.count += 1;
      continue;
    }
    counts.set(digest, {
      count: 1,
      example: event,
    });
  }

  return counts;
}

function diffCounts(
  left: Map<string, { count: number; example: ComparableEvent }>,
  right: Map<string, { count: number; example: ComparableEvent }>,
): BridgeParityDiff[] {
  const diffs: BridgeParityDiff[] = [];

  for (const [digest, entry] of left) {
    const rightCount = right.get(digest)?.count ?? 0;
    if (entry.count <= rightCount) {
      continue;
    }

    diffs.push({
      count: entry.count - rightCount,
      digest,
      example: entry.example,
    });
  }

  return diffs.sort((a, b) => a.digest.localeCompare(b.digest));
}

export function compareBridgeParity(options: {
  readonly importProject: string;
  readonly legacyInputPaths: readonly string[];
  readonly runtimeInputPaths: readonly string[];
}): BridgeParityReport {
  const legacy = translateLegacySnapshot({
    importProject: options.importProject,
    inputPaths: options.legacyInputPaths,
    seedMissingTasks: false,
  });
  const runtime = readRuntimeSnapshot(options.runtimeInputPaths);

  const legacyComparable = legacy.events.map((event: TranslatedLegacyEvent) =>
    toComparableEvent(event),
  );
  const runtimeComparable = runtime.events.map((event) => toComparableEvent(event));

  const legacyCounts = countByDigest(legacyComparable);
  const runtimeCounts = countByDigest(runtimeComparable);
  const legacyOnly = diffCounts(legacyCounts, runtimeCounts);
  const runtimeOnly = diffCounts(runtimeCounts, legacyCounts);
  const matchedDigests = [...legacyCounts.keys()].filter((digest) =>
    runtimeCounts.has(digest),
  ).length;

  return {
    legacyOnly,
    legacyQuarantineCount: legacy.quarantined.length,
    legacyTranslatedCount: legacy.translatedEvents,
    matchedDigests,
    runtimeOnly,
    runtimeReadCount: runtime.events.length,
    status:
      legacyOnly.length === 0 && runtimeOnly.length === 0
        ? "ok"
        : "drift",
  };
}
