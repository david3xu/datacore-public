import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { prettyJson } from "@datacore/workspace-tooling/json";
import type { StorageAdapter } from "../../adapters/storage/contract.js";
import type { StoredEvent } from "../../platform/events/envelope.js";
import { LIMIT_MAX } from "../../platform/contracts/bounds.js";

export const MEMORY_PROJECTION_EVENT_TYPES = [
  "conversation",
  "decision",
  "lesson",
  "note",
  "session_briefing",
] as const;

export type OptionalProjectionStatus = "not_configured" | "ready" | "rebuild_required";

export interface RelevanceProjectionStatusInput {
  readonly limit?: number;
  readonly projects: readonly string[] | null;
}

export interface RelevanceProjectionStatusProvider {
  statusFor(input: RelevanceProjectionStatusInput): Promise<Exclude<OptionalProjectionStatus, "not_configured">>;
}

interface RelevanceProjectionManifest {
  readonly content_hashes: Record<string, string>;
  readonly event_count: number;
  readonly event_ids: readonly string[];
  readonly fallback_read_model: "postgres_fts";
  readonly generated_at: string;
  readonly identity_key: "event_id";
  readonly kind: "semantic_vector";
  readonly rebuild_strategy: "replay_runtime_events";
  readonly source_of_truth: "events";
  readonly version: 1;
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableJson(entry)).join(",")}]`;
  }

  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableJson(object[key])}`)
    .join(",")}}`;
}

function relevanceProjectionContentHash(event: StoredEvent): string {
  const hash = createHash("sha256");
  hash.update(event.eventId);
  hash.update("\0");
  hash.update(event.project);
  hash.update("\0");
  hash.update(event.source);
  hash.update("\0");
  hash.update(event.type);
  hash.update("\0");
  hash.update(event.timestamp);
  hash.update("\0");
  hash.update(event.content);
  hash.update("\0");
  hash.update(stableJson(event.context ?? null));
  return `sha256:${hash.digest("hex")}`;
}

function sortProjectionEvents(events: readonly StoredEvent[]): readonly StoredEvent[] {
  return [...events].sort((left, right) => {
    const timestampOrder = left.timestamp.localeCompare(right.timestamp);
    if (timestampOrder !== 0) {
      return timestampOrder;
    }
    return left.eventId.localeCompare(right.eventId);
  });
}

export function buildRelevanceProjectionManifest(
  events: readonly StoredEvent[],
  generatedAt: Date = new Date(),
): RelevanceProjectionManifest {
  const sortedEvents = sortProjectionEvents(events);
  const contentHashes: Record<string, string> = {};
  for (const event of sortedEvents) {
    contentHashes[event.eventId] = relevanceProjectionContentHash(event);
  }

  return {
    content_hashes: contentHashes,
    event_count: sortedEvents.length,
    event_ids: sortedEvents.map((event) => event.eventId),
    fallback_read_model: "postgres_fts",
    generated_at: generatedAt.toISOString(),
    identity_key: "event_id",
    kind: "semantic_vector",
    rebuild_strategy: "replay_runtime_events",
    source_of_truth: "events",
    version: 1,
  };
}

function isRelevanceProjectionManifest(value: unknown): value is RelevanceProjectionManifest {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<RelevanceProjectionManifest>;
  return candidate.version === 1
    && candidate.kind === "semantic_vector"
    && candidate.identity_key === "event_id"
    && candidate.source_of_truth === "events"
    && candidate.fallback_read_model === "postgres_fts"
    && candidate.rebuild_strategy === "replay_runtime_events"
    && typeof candidate.generated_at === "string"
    && Number.isInteger(candidate.event_count)
    && Array.isArray(candidate.event_ids)
    && candidate.event_ids.every((entry) => typeof entry === "string")
    && !!candidate.content_hashes
    && typeof candidate.content_hashes === "object";
}

export function projectionManifestStatus(
  manifest: RelevanceProjectionManifest,
  events: readonly StoredEvent[],
): Exclude<OptionalProjectionStatus, "not_configured"> {
  const expectedManifest = buildRelevanceProjectionManifest(
    events,
    new Date(manifest.generated_at),
  );

  if (manifest.event_count !== expectedManifest.event_count) {
    return "rebuild_required";
  }

  if (manifest.event_ids.join("\n") !== expectedManifest.event_ids.join("\n")) {
    return "rebuild_required";
  }

  for (const eventId of expectedManifest.event_ids) {
    if (manifest.content_hashes[eventId] !== expectedManifest.content_hashes[eventId]) {
      return "rebuild_required";
    }
  }

  return "ready";
}

export async function readRelevanceProjectionManifest(
  manifestPath: string,
): Promise<RelevanceProjectionManifest | null> {
  try {
    const raw = await readFile(manifestPath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return isRelevanceProjectionManifest(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function writeRelevanceProjectionManifest(
  manifestPath: string,
  manifest: RelevanceProjectionManifest,
): Promise<void> {
  await mkdir(dirname(manifestPath), { recursive: true });
  await writeFile(manifestPath, `${prettyJson(manifest)}\n`, "utf8");
}

export async function listRelevanceProjectionEvents(
  eventStore: Pick<StorageAdapter, "listRecent">,
  input: RelevanceProjectionStatusInput,
): Promise<readonly StoredEvent[]> {
  const limit = input.limit ?? LIMIT_MAX;
  const batches = await Promise.all(
    MEMORY_PROJECTION_EVENT_TYPES.map((type) =>
      eventStore.listRecent({
        limit,
        projects: input.projects,
        type,
      }),
    ),
  );
  const byEventId = new Map<string, StoredEvent>();
  for (const event of batches.flat()) {
    byEventId.set(event.eventId, event);
  }
  return sortProjectionEvents([...byEventId.values()]);
}

export class FileRelevanceProjectionStatusProvider implements RelevanceProjectionStatusProvider {
  constructor(
    private readonly eventStore: Pick<StorageAdapter, "listRecent">,
    private readonly manifestPath: string,
  ) {}

  async statusFor(
    input: RelevanceProjectionStatusInput,
  ): Promise<Exclude<OptionalProjectionStatus, "not_configured">> {
    const [manifest, events] = await Promise.all([
      readRelevanceProjectionManifest(this.manifestPath),
      listRelevanceProjectionEvents(this.eventStore, input),
    ]);

    if (!manifest) {
      return "rebuild_required";
    }

    return projectionManifestStatus(manifest, events);
  }
}
