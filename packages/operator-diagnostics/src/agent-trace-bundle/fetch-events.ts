import { isJsonObject } from "@datacore/runtime-contracts/json";
import { RUNTIME_EVENTS_PATH } from "@datacore/runtime-contracts/runtime-http-paths";

import { normalizeRuntimeBaseUrl } from "../http/urls.ts";
import type { RuntimeEvent } from "./event-normalization.ts";

const EVENTS_PAGE_LIMIT = 100;

function isRuntimeEvent(value: unknown): value is RuntimeEvent {
  return isJsonObject(value) &&
    typeof value.event_id === "string" &&
    typeof value.timestamp === "string" &&
    typeof value.type === "string" &&
    typeof value.source === "string" &&
    (value.content === undefined || typeof value.content === "string") &&
    (value.context === undefined || isJsonObject(value.context));
}

/**
 * Every event for a project, newest first, de-duplicated.
 *
 * Stops when a page contributes no new id. That termination condition also
 * covers the degenerate case of a server that ignores `until`, which would
 * otherwise loop forever returning the same newest page.
 */
export async function fetchAllEvents(input: {
  readonly project: string;
  readonly runtimeUrl: string;
  readonly runtimeToken: string;
  readonly fetchImpl?: typeof fetch;
}): Promise<readonly RuntimeEvent[]> {
  const doFetch = input.fetchImpl ?? fetch;
  const seen = new Map<string, RuntimeEvent>();
  let until: string | undefined;

  for (let page = 0; page < 1000; page += 1) {
    const url = new URL(
      RUNTIME_EVENTS_PATH,
      `${normalizeRuntimeBaseUrl(input.runtimeUrl)}/`,
    );
    url.searchParams.set("project", input.project);
    url.searchParams.set("limit", String(EVENTS_PAGE_LIMIT));
    if (until) url.searchParams.set("until", until);

    const response = await doFetch(url.toString(), {
      headers: { Authorization: `Bearer ${input.runtimeToken}` },
    });
    if (!response.ok) {
      throw new Error(`Runtime returned ${response.status} listing events for ${input.project}.`);
    }
    const payload: unknown = await response.json();
    if (!isJsonObject(payload) || !Array.isArray(payload.events)) {
      throw new Error(`Runtime returned a malformed events page for ${input.project}.`);
    }
    const events = payload.events.filter(isRuntimeEvent);
    if (events.length !== payload.events.length) {
      throw new Error(`Runtime returned a malformed event for ${input.project}.`);
    }
    if (events.length === 0) break;

    let added = 0;
    let oldest: string | undefined;
    for (const event of events) {
      if (!seen.has(event.event_id)) {
        seen.set(event.event_id, event);
        added += 1;
      }
      if (!oldest || event.timestamp < oldest) oldest = event.timestamp;
    }
    if (added === 0 || !oldest || oldest === until) break;
    until = oldest;
  }

  return [...seen.values()].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}
