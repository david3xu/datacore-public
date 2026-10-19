import { readOptionalString } from "@datacore/lifecycle-vocabulary";

import { jsonResponse } from "../helpers.ts";
import { readProjectQuery, readQueryLimit } from "../query-params.ts";
import { MockRuntimeStore } from "../store/runtime-store.ts";

export function listEvents(store: MockRuntimeStore, url: URL): Response {
  const project = readProjectQuery(url, store.defaultProject);
  const type = readOptionalString(url.searchParams.get("type"));
  const since = readOptionalString(url.searchParams.get("since"));
  const until = readOptionalString(url.searchParams.get("until"));
  const limit = readQueryLimit(url, 50);

  const events = store.events
    .filter((event) => event.project === project)
    .filter((event) => (type ? event.type === type : true))
    .filter((event) => (since ? event.timestamp >= since : true))
    .filter((event) => (until ? event.timestamp <= until : true))
    .sort((left, right) => left.timestamp.localeCompare(right.timestamp))
    .slice(0, limit);

  return jsonResponse({
    count: events.length,
    events,
    project,
  });
}
