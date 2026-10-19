import { jsonResponse } from "../../platform/http/index.js";
import { ConfigurationError } from "../../platform/errors/index.js";
import { readOptionalString as readOptionalQueryString } from "@datacore/lifecycle-vocabulary";
import { isRuntimeWorkerSessionState } from "@datacore/runtime-contracts/runtime-client-contracts";
import { parseOptionalIntegerQueryParameter } from "../shared/query.js";
import type {
  ListWorkerSessionsResult,
  WorkerSessionState,
  WorkerSessionsService,
} from "./sessions.js";

function readOptionalWorkerSessionState(
  value: string | null,
): WorkerSessionState | undefined {
  const normalized = readOptionalQueryString(value);
  if (!normalized) {
    return undefined;
  }

  if (!isRuntimeWorkerSessionState(normalized)) {
    throw new ConfigurationError(
      '"state" must be one of: active, stale, closed.',
      422,
      {
        parameter: "state",
        value: normalized,
      },
    );
  }

  return normalized;
}

function toApiWorkerSessionsResponse(result: ListWorkerSessionsResult) {
  return {
    count: result.count,
    project: result.project,
    sessions: result.sessions.map((session) => ({
      closed_at: session.closedAt ?? null,
      event_id: session.eventId,
      external_session_id: session.externalSessionId,
      last_resumed_at: session.lastResumedAt ?? null,
      last_used_at: session.lastUsedAt,
      opened_at: session.openedAt,
      owner_agent: session.ownerAgent,
      project: session.project,
      resume_supported: session.resumeSupported,
      state: session.state,
      task_id: session.taskId ?? null,
      tool: session.tool,
      updated_at: session.updatedAt,
    })),
  };
}

export async function handleListWorkerSessions(
  request: Request,
  workerSessionsService: WorkerSessionsService,
): Promise<Response> {
  const url = new URL(request.url);
  const parsedState = readOptionalWorkerSessionState(url.searchParams.get("state"));

  const result = await workerSessionsService.listWorkerSessions({
    limit: parseOptionalIntegerQueryParameter(
      url.searchParams.get("limit"),
      "limit",
    ),
    ownerAgent: url.searchParams.get("owner_agent") ?? undefined,
    project: url.searchParams.get("project") ?? undefined,
    state: parsedState,
    taskId: url.searchParams.get("task_id") ?? undefined,
    tool: url.searchParams.get("tool") ?? undefined,
  });

  return jsonResponse(toApiWorkerSessionsResponse(result));
}
