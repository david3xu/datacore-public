import {
  RUNTIME_AUTH_RESOLVE_PATH,
  RUNTIME_EVENTS_PATH,
  RUNTIME_HEALTH_PATH,
  RUNTIME_MEMORY_COMPRESSION_CANDIDATES_PATH,
  RUNTIME_READY_PATH,
  RUNTIME_TASK_CLAIMS_PATH,
  RUNTIME_TASK_CLAIMS_RELEASE_PATH,
  RUNTIME_TASK_TEAM_STATE_PATH,
  RUNTIME_TASKS_PATH,
  RUNTIME_TASKS_PREFIX,
  RUNTIME_WORKER_SESSIONS_PATH,
} from "@datacore/runtime-contracts/runtime-http-paths";

import { errorResponse, jsonResponse } from "./helpers.ts";
import { MockRuntimeAuth } from "./auth.ts";
import { MockRuntimeState } from "./state.ts";

export function createMockRuntimeRequestHandler(
  auth: MockRuntimeAuth,
  state: MockRuntimeState,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === RUNTIME_HEALTH_PATH) {
      return jsonResponse({ status: "ok" });
    }
    if (request.method === "GET" && url.pathname === RUNTIME_READY_PATH) {
      return jsonResponse({ status: "ready" });
    }
    if (request.method === "GET" && url.pathname === RUNTIME_AUTH_RESOLVE_PATH) {
      const identity = auth.authenticate(request, []);
      if (identity instanceof Response) return identity;
      return state.resolveIdentity(identity);
    }
    if (request.method === "GET" && url.pathname === RUNTIME_TASKS_PATH) {
      const identity = auth.authenticate(request, ["tasks:read"]);
      if (identity instanceof Response) return identity;
      return state.listTasks(url);
    }
    if (request.method === "GET" && url.pathname === RUNTIME_TASK_TEAM_STATE_PATH) {
      const identity = auth.authenticate(request, ["tasks:read"]);
      if (identity instanceof Response) return identity;
      return state.listTaskTeamState(url);
    }
    if (request.method === "POST" && url.pathname === RUNTIME_TASKS_PATH) {
      const identity = auth.authenticate(request, ["tasks:write"]);
      if (identity instanceof Response) return identity;
      return await state.startTask(request, identity);
    }
    if (request.method === "POST" && url.pathname === RUNTIME_TASK_CLAIMS_PATH) {
      const identity = auth.authenticate(request, ["tasks:write"]);
      if (identity instanceof Response) return identity;
      return await state.claimTask(request, identity);
    }
    if (request.method === "POST" && url.pathname === RUNTIME_TASK_CLAIMS_RELEASE_PATH) {
      const identity = auth.authenticate(request, ["tasks:write"]);
      if (identity instanceof Response) return identity;
      return await state.releaseClaim(request);
    }
    if (request.method === "PATCH" && url.pathname.startsWith(RUNTIME_TASKS_PREFIX)) {
      const identity = auth.authenticate(request, ["tasks:write"]);
      if (identity instanceof Response) return identity;
      const taskId = decodeURIComponent(url.pathname.slice(RUNTIME_TASKS_PREFIX.length));
      return await state.updateTask(request, taskId, identity);
    }
    if (request.method === "GET" && url.pathname === RUNTIME_EVENTS_PATH) {
      const identity = auth.authenticate(request, ["events:read"]);
      if (identity instanceof Response) return identity;
      return state.listEvents(url);
    }
    if (request.method === "GET" && url.pathname === RUNTIME_WORKER_SESSIONS_PATH) {
      const identity = auth.authenticate(request, ["events:read"]);
      if (identity instanceof Response) return identity;
      return state.listWorkerSessions(url);
    }
    if (request.method === "GET" && url.pathname === RUNTIME_MEMORY_COMPRESSION_CANDIDATES_PATH) {
      const identity = auth.authenticate(request, ["events:read"]);
      if (identity instanceof Response) return identity;
      return state.listMemoryCompressionCandidates(url);
    }
    if (request.method === "POST" && url.pathname === RUNTIME_EVENTS_PATH) {
      const identity = auth.authenticate(request, ["events:write"]);
      if (identity instanceof Response) return identity;
      return await state.appendEvent(request, identity);
    }

    return errorResponse(404, "Not found.");
  };
}
