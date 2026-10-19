import {
  jsonResponse,
  readRequiredBoolean,
  readRequiredString,
} from "../helpers.ts";
import { readOptionalString } from "@datacore/lifecycle-vocabulary";
import { MockRuntimeStore } from "../store/runtime-store.ts";
import { readProjectQuery, readQueryLimit } from "../query-params.ts";

export function listWorkerSessions(store: MockRuntimeStore, url: URL): Response {
  const project = readProjectQuery(url, store.defaultProject);
  const ownerAgent = readOptionalString(url.searchParams.get("owner_agent"));
  const toolFilter = readOptionalString(url.searchParams.get("tool"));
  const stateFilter = readOptionalString(url.searchParams.get("state"));
  const limit = readQueryLimit(url, 100);

  const sessions = new Map<string, Record<string, unknown>>();
  const events = [...store.events]
    .filter((event) => event.project === project && event.type === "worker_session")
    .sort((left, right) => {
      const timestampCompare = right.timestamp.localeCompare(left.timestamp);
      if (timestampCompare !== 0) {
        return timestampCompare;
      }
      return right.event_id.localeCompare(left.event_id);
    });

  for (const event of events) {
    const tool = readRequiredString(event.context?.tool, "tool");
    const owner = readRequiredString(event.source, "source");
    const state = readRequiredString(event.context?.state, "state");
    const session = {
      closed_at: readOptionalString(event.context?.closed_at),
      event_id: event.event_id,
      external_session_id: readRequiredString(event.context?.external_session_id, "external_session_id"),
      last_resumed_at: readOptionalString(event.context?.last_resumed_at),
      last_used_at: readRequiredString(event.context?.last_used_at, "last_used_at"),
      opened_at: readRequiredString(event.context?.opened_at, "opened_at"),
      owner_agent: owner,
      project: event.project,
      resume_supported: readRequiredBoolean(event.context?.resume_supported, "resume_supported"),
      state,
      task_id: readOptionalString(event.context?.task_id),
      tool,
      updated_at: event.timestamp,
    };

    if (ownerAgent && session.owner_agent !== ownerAgent) {
      continue;
    }
    if (toolFilter && session.tool !== toolFilter) {
      continue;
    }
    if (stateFilter && session.state !== stateFilter) {
      continue;
    }

    const key = store.workerSessionKey(project, session.owner_agent, session.tool);
    if (sessions.has(key)) {
      continue;
    }
    sessions.set(key, session);
    if (sessions.size >= limit) {
      break;
    }
  }

  return jsonResponse({
    count: sessions.size,
    project,
    sessions: [...sessions.values()],
  });
}
