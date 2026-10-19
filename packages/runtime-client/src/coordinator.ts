import {
  mapRuntimeTaskClaimResponse,
  mapRuntimeTaskTeamStateResponse,
  mapRuntimeWorkerSessionResponse,
  type RuntimeTaskClaimResponse,
  type RuntimeTaskTeamStateResponse,
} from "@datacore/runtime-contracts";

import {
  filterRunnableTasks,
} from "./coordinator/helpers.ts";
import {
  mapEventEnvelope,
  mapMemoryCompressionCandidates,
  type RuntimeEventEnvelopeResponse,
  type RuntimeEventsResponse,
  type RuntimeMemoryCompressionCandidatesResponse,
  type RuntimeTasksResponse,
  type RuntimeWorkerSessionsResponse,
} from "./coordinator/mappers.ts";
import {
  buildAppendEventRequest,
  buildClaimTaskRequest,
  buildPublishExecutorCapabilityProjectionRequest,
  buildListEventsUrl,
  buildListMemoryCompressionCandidatesUrl,
  buildListRunnableTasksUrl,
  buildListTasksUrl,
  buildListWorkerSessionsUrl,
  buildReleaseTaskClaimRequest,
  buildStartTaskRequest,
  buildTaskTeamStateUrl,
  buildUpdateTaskRequest,
  buildWarmStartRequest,
} from "./coordinator/requests.ts";
import { RuntimeClientError } from "./errors.ts";
import { RuntimeHttpTransport, type RuntimeHttpTransportOptions } from "./transport.ts";

import type {
  AppendEventInput,
  ClaimTaskInput,
  GetTaskTeamStateInput,
  ListEventsInput,
  ListMemoryCompressionCandidatesInput,
  ListTasksInput,
  ListWorkerSessionsInput,
  PublishedExecutorCapabilityProjection,
  PublishExecutorCapabilityProjectionInput,
  ReleaseTaskClaimInput,
  RuntimeEventEnvelope,
  RuntimeMemoryCompressionCandidates,
  RuntimeTask,
  RuntimeTaskClaim,
  RuntimeTaskTeamState,
  RuntimeWorkerSession,
  StartTaskInput,
  UpdateTaskInput,
  WarmStartInput,
  WarmStartResponse,
} from "./coordinator/types.ts";

export type {
  AppendEventInput,
  ClaimTaskInput,
  GetTaskTeamStateInput,
  ListEventsInput,
  ListMemoryCompressionCandidatesInput,
  ListTasksInput,
  ListWorkerSessionsInput,
  PublishedExecutorCapabilityProjection,
  PublishExecutorCapabilityProjectionInput,
  ReleaseTaskClaimInput,
  RuntimeEventEnvelope,
  RuntimeMemoryCompressionCandidate,
  RuntimeMemoryCompressionCandidates,
  RuntimeMemoryCompressionLatestBriefing,
  RuntimeTask,
  RuntimeTaskClaim,
  RuntimeTaskEvent,
  RuntimeTaskTeamState,
  RuntimeWorkerSession,
  StartTaskInput,
  UpdateTaskInput,
  WarmStartInput,
  WarmStartResponse,
  WarmStartTaskBrief,
} from "./coordinator/types.ts";

export interface RuntimeClientOptions extends RuntimeHttpTransportOptions {
  readonly bearerToken: string;
  /**
   * Optional predicate applied by `listRunnableTasks` after Runtime's
   * status projection and the package-level runnable-status check. When
   * undefined, the unfiltered behaviour is preserved bit-identical to
   * pre-ADR-0016 callers. The predicate is constructed by Coordinator
   * from a deploy-time configuration; the package itself stays unaware
   * of the filter language. See ADR 0016.
   */
  readonly dispatchFilter?: (task: RuntimeTask) => boolean;
  /**
   * Explicit service-side scope for list/poll operations. This is not a
   * default work project; task and event writes must pass `project`.
   */
  readonly projectScope?: string;
  readonly taskScanLimit: number;
}

export class CoordinatorRuntimeClient extends RuntimeHttpTransport {
  constructor(private readonly options: RuntimeClientOptions) {
    super(options);
  }

  async listRunnableTasks(): Promise<readonly RuntimeTask[]> {
    const response = await this.requestWithBearer(
      buildListRunnableTasksUrl(
        this.options.url,
        this.options.projectScope,
        this.options.taskScanLimit,
      ),
      this.options.bearerToken,
    );

    if (!response.ok) {
      throw new RuntimeClientError(
        `Runtime returned ${response.status} for task polling.`,
        response.status,
      );
    }

    const payload = (await this.readJsonBody(response)) as RuntimeTasksResponse;
    return filterRunnableTasks(payload.tasks, this.options.dispatchFilter);
  }

  async listTasks(input: ListTasksInput = {}): Promise<readonly RuntimeTask[]> {
    const payload = await this.requestJson<RuntimeTasksResponse>(
      buildListTasksUrl(this.options.url, this.options.projectScope, input),
      (status) => `Runtime returned ${status} for task listing.`,
    );
    return payload.tasks;
  }

  async startTask(input: StartTaskInput): Promise<RuntimeEventEnvelope> {
    const request = buildStartTaskRequest(this.options.url, input);
    return mapEventEnvelope(
      await this.requestJson<RuntimeEventEnvelopeResponse>(
        request.url,
        (status) => `Runtime returned ${status} for task start.`,
        request.init,
      ),
    );
  }

  async listMemoryCompressionCandidates(
    input: ListMemoryCompressionCandidatesInput = {},
  ): Promise<RuntimeMemoryCompressionCandidates> {
    return mapMemoryCompressionCandidates(
      await this.requestJson<RuntimeMemoryCompressionCandidatesResponse>(
        buildListMemoryCompressionCandidatesUrl(
          this.options.url,
          this.options.projectScope,
          input,
        ),
        (status) =>
          `Runtime returned ${status} for memory compression candidates.`,
      ),
    );
  }

  async claimTask(input: ClaimTaskInput): Promise<RuntimeTaskClaim> {
    const request = buildClaimTaskRequest(this.options.url, input);
    return mapRuntimeTaskClaimResponse(
      await this.requestJson<RuntimeTaskClaimResponse>(
        request.url,
        (status) => `Runtime returned ${status} for task claim.`,
        request.init,
      ),
    );
  }

  async publishExecutorCapabilityProjection(
    input: PublishExecutorCapabilityProjectionInput,
  ): Promise<PublishedExecutorCapabilityProjection> {
    const request = buildPublishExecutorCapabilityProjectionRequest(
      this.options.url,
      input,
    );
    const response = await this.requestJson<{
      readonly capability_count: number;
      readonly coordinator_agent_id: string;
      readonly projection_version: number;
      readonly stored_at: string;
    }>(
      request.url,
      (status) =>
        `Runtime returned ${status} for executor capability projection publish.`,
      request.init,
    );
    return {
      capabilityCount: response.capability_count,
      coordinatorAgentId: response.coordinator_agent_id,
      projectionVersion: response.projection_version,
      storedAt: response.stored_at,
    };
  }

  async getTaskTeamState(input: GetTaskTeamStateInput): Promise<RuntimeTaskTeamState> {
    return mapRuntimeTaskTeamStateResponse(
      await this.requestJson<RuntimeTaskTeamStateResponse>(
        buildTaskTeamStateUrl(this.options.url, input),
        (status) => `Runtime returned ${status} for task team state.`,
      ),
    );
  }

  async releaseTaskClaim(input: ReleaseTaskClaimInput): Promise<RuntimeTaskClaim> {
    const request = buildReleaseTaskClaimRequest(
      this.options.url,
      input,
    );
    return mapRuntimeTaskClaimResponse(
      await this.requestJson<RuntimeTaskClaimResponse>(
        request.url,
        (status) => `Runtime returned ${status} for task-claim release.`,
        request.init,
      ),
    );
  }

  async updateTask(input: UpdateTaskInput): Promise<RuntimeEventEnvelope> {
    const request = buildUpdateTaskRequest(this.options.url, input);
    return mapEventEnvelope(
      await this.requestJson<RuntimeEventEnvelopeResponse>(
        request.url,
        (status) => `Runtime returned ${status} for task update.`,
        request.init,
      ),
    );
  }

  async appendEvent(input: AppendEventInput): Promise<RuntimeEventEnvelope> {
    const request = buildAppendEventRequest(this.options.url, input);
    return mapEventEnvelope(
      await this.requestJson<RuntimeEventEnvelopeResponse>(
        request.url,
        (status) => `Runtime returned ${status} for event append.`,
        request.init,
      ),
    );
  }

  async listEvents(input: ListEventsInput = {}): Promise<readonly RuntimeEventEnvelope[]> {
    const payload = await this.requestJson<RuntimeEventsResponse>(
      buildListEventsUrl(this.options.url, this.options.projectScope, input),
      (status) => `Runtime returned ${status} for event listing.`,
    );
    return payload.events.map(mapEventEnvelope);
  }

  async listWorkerSessions(
    input: ListWorkerSessionsInput = {},
  ): Promise<readonly RuntimeWorkerSession[]> {
    const payload = await this.requestJson<RuntimeWorkerSessionsResponse>(
      buildListWorkerSessionsUrl(this.options.url, this.options.projectScope, input),
      (status) => `Runtime returned ${status} for worker-session listing.`,
    );
    return payload.sessions.map(mapRuntimeWorkerSessionResponse);
  }

  /**
   * Calls Runtime's `warm_start` (ADR 0022). When `taskId` is set, the
   * response carries a structured `task_brief`; this client surface
   * narrows to the fields Coordinator currently consumes during
   * dispatch (`brief_event_id`, summary, project) so the type stays
   * forward-compatible as the Runtime brief shape grows. Callers that
   * need richer fields can re-fetch via Runtime directly.
   */
  async warmStart(input: WarmStartInput): Promise<WarmStartResponse> {
    const request = buildWarmStartRequest(
      this.options.url,
      this.options.projectScope,
      input,
    );
    return await this.requestJson<WarmStartResponse>(
      request.url,
      (status) => `Runtime returned ${status} for warm-start.`,
      request.init,
    );
  }

  private async requestJson<T>(
    url: URL,
    fallbackMessage: (status: number) => string,
    init?: RequestInit,
  ): Promise<T> {
    const response = await this.requestWithRuntimeErrorMapping(
      url,
      this.options.bearerToken,
      fallbackMessage,
      init,
    );
    return (await this.readJsonBody(response)) as T;
  }
}
