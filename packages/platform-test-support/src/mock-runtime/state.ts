import { appendEvent } from "./commands/event-commands.ts";
import { claimTask, releaseClaim } from "./commands/task-leases.ts";
import { startTask, updateTask } from "./commands/task-lifecycle.ts";
import { jsonResponse } from "./helpers.ts";
import { listTaskTeamState } from "./projections/task-team-state.ts";
import { listMemoryCompressionCandidates } from "./projections/memory-compression-candidates.ts";
import { listWorkerSessions } from "./projections/worker-sessions.ts";
import { listEvents } from "./queries/event-queries.ts";
import { listTasks } from "./queries/task-queries.ts";
import { MockRuntimeStore } from "./store/runtime-store.ts";
import type { AuthIdentity, StartMockRuntimeServerInput } from "./types.ts";

export class MockRuntimeState {
  private readonly store: MockRuntimeStore;

  constructor(input: Pick<
    StartMockRuntimeServerInput,
    | "defaultProject"
    | "runtimeCurrentSource"
    | "runtimeCurrentSourceGateProjects"
    | "taskEvidenceGateProjects"
  >) {
    this.store = new MockRuntimeStore(input);
  }

  listTasks(url: URL): Response {
    return listTasks(this.store, url);
  }

  listTaskTeamState(url: URL): Response {
    return listTaskTeamState(this.store, url);
  }

  async startTask(request: Request, identity: AuthIdentity): Promise<Response> {
    return await startTask(this.store, request, identity);
  }

  async updateTask(request: Request, taskId: string, identity: AuthIdentity): Promise<Response> {
    return await updateTask(this.store, request, taskId, identity);
  }

  async claimTask(request: Request, identity: AuthIdentity): Promise<Response> {
    return await claimTask(this.store, request, identity);
  }

  async releaseClaim(request: Request): Promise<Response> {
    return await releaseClaim(this.store, request);
  }

  async appendEvent(request: Request, identity: AuthIdentity): Promise<Response> {
    return await appendEvent(this.store, request, identity);
  }

  resolveIdentity(identity: AuthIdentity): Response {
    return jsonResponse({
      authenticated_agent_id: identity.authenticatedAgentId,
      effective_agent_id: identity.forwardedAgentId ?? identity.authenticatedAgentId,
      forwarded_agent_id: identity.forwardedAgentId,
      legacy_shared: identity.authenticatedAgentId === "bootstrap",
      scopes: [...identity.scopes],
    });
  }

  listEvents(url: URL): Response {
    return listEvents(this.store, url);
  }

  listWorkerSessions(url: URL): Response {
    return listWorkerSessions(this.store, url);
  }

  listMemoryCompressionCandidates(url: URL): Response {
    return listMemoryCompressionCandidates(this.store.defaultProject, url);
  }
}
