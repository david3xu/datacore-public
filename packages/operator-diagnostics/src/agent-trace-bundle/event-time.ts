// Normalize event timestamps and order events for trace summaries.
import { isJsonObject } from "@datacore/runtime-contracts/json";
import type { RuntimeEvent } from "./event-normalization.ts";

/**
 * When an event actually happened. Migrated events retain their original
 * timestamp in context metadata; their stored timestamp is the replay time.
 */
export function occurredAt(event: RuntimeEvent): number | undefined {
  const metadata = isJsonObject(event.context?.metadata) ? event.context.metadata : undefined;
  const original = metadata?.original_timestamp;
  const parsedOriginal = typeof original === "string" ? Date.parse(original) : Number.NaN;
  if (Number.isFinite(parsedOriginal)) return parsedOriginal;
  const parsed = Date.parse(event.timestamp);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** ISO display timestamp, retaining the stored value when it is unparseable. */
export function occurredAtIso(event: RuntimeEvent): string {
  const occurred = occurredAt(event);
  return occurred === undefined ? event.timestamp : epochMillisecondsToIso(occurred);
}

export function epochMillisecondsToIso(timestamp: number): string {
  return new Date(timestamp).toISOString();
}

export function compareOccurrenceTimes(
  left: number | undefined,
  right: number | undefined,
  invalidTimestamp = Number.POSITIVE_INFINITY,
): number {
  const leftTime = left ?? invalidTimestamp;
  const rightTime = right ?? invalidTimestamp;
  if (leftTime === rightTime) return 0;
  if (leftTime < rightTime) return -1;
  if (leftTime > rightTime) return 1;
  return 0;
}

/** Sort by occurrence time, resolving timestamps once and retaining input order for ties. */
export function sortEventsByOccurrence(
  events: readonly RuntimeEvent[],
  invalidTimestamp = Number.POSITIVE_INFINITY,
): RuntimeEvent[] {
  return events
    .map((event, index) => ({ event, index, occurred: occurredAt(event) }))
    .sort(
      (left, right) =>
        compareOccurrenceTimes(left.occurred, right.occurred, invalidTimestamp) ||
        left.index - right.index,
    )
    .map(({ event }) => event);
}
