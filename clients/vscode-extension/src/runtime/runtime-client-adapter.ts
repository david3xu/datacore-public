import {
  RUNTIME_AUTH_RESOLVE_PATH,
  RUNTIME_HEALTH_PATH,
  RUNTIME_READY_PATH,
  RUNTIME_TASK_TEAM_STATE_PATH,
  RUNTIME_TASKS_PATH,
} from "@datacore/runtime-contracts/runtime-http-paths";
import {
  mapRuntimeTaskTeamStateResponse,
  type RuntimeTaskTeamStateResponse,
} from "@datacore/runtime-contracts/runtime-client-contracts";

import type { ChatContextState } from "../chat/chat-state";
import { readDatacoreConfig, readRuntimeToken } from "../shared/config";
import {
  buildChatRequestTaskBody,
  type ChatRequestAttachment,
  type ChatRequestMemory,
} from "./chat-request";
import { type LinkedTaskOutcome, toLinkedTaskVisibility } from "./linked-task";
import { getJson, postJson, type HttpOutcome } from "./runtime-http";
import type {
  RuntimeAuthResult,
  RuntimeConnection,
  RuntimeReadiness,
  TaskFallbackOutcome,
} from "./runtime-connection";

// The Runtime /ready payload reports this overall status value when healthy.
const READY_STATUS_OK = "ok";

function isUnauthorizedStatus(status: number): boolean {
  return status === 401 || status === 403;
}

function isNotFoundStatus(status: number): boolean {
  return status === 404;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string";
}

function isOptionalNumber(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "number";
}

function isTaskClaimResponse(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.claimed_at === "string" &&
    typeof value.claimant_agent_id === "string" &&
    typeof value.expires_at === "string" &&
    typeof value.lease_id === "string" &&
    typeof value.project === "string" &&
    typeof value.task_id === "string" &&
    value.work_kind === "task" &&
    isOptionalString(value.released_at) &&
    isOptionalString(value.task_type)
  );
}

function isTaskTeamWorkerResponse(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.agent_id === "string" &&
    typeof value.live === "boolean" &&
    typeof value.registered === "boolean" &&
    isOptionalString(value.cli) &&
    isOptionalString(value.last_heartbeat_at) &&
    isOptionalString(value.launcher) &&
    isOptionalString(value.live_session_started_at) &&
    isOptionalString(value.liveness_reason) &&
    isOptionalString(value.liveness_state) &&
    isOptionalString(value.model_alias) &&
    isOptionalNumber(value.stale_after_seconds)
  );
}

function isLatestTaskActionResponse(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.action === "string" &&
    typeof value.event_id === "string" &&
    typeof value.source === "string" &&
    typeof value.timestamp === "string" &&
    isOptionalString(value.requested_assigned_to)
  );
}

function isLatestReviewVerdictResponse(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.content === "string" &&
    Array.isArray(value.evidence) &&
    value.evidence.every((item) => typeof item === "string") &&
    typeof value.event_id === "string" &&
    typeof value.source === "string" &&
    typeof value.timestamp === "string" &&
    typeof value.verdict === "string"
  );
}

function isLifecycleReadinessResponse(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.ready === "boolean" &&
    typeof value.summary === "string" &&
    Array.isArray(value.blockers) &&
    value.blockers.every(
      (blocker) =>
        isRecord(blocker) &&
        typeof blocker.category === "string" &&
        typeof blocker.reason === "string" &&
        isOptionalString(blocker.escalation_reason) &&
        isOptionalString(blocker.related_task_id) &&
        (blocker.missing_evidence === undefined ||
          (Array.isArray(blocker.missing_evidence) &&
            blocker.missing_evidence.every((item) => typeof item === "string"))),
    )
  );
}

function isWakeReadinessResponse(value: unknown): boolean {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.reason === "string" &&
    typeof value.state === "string" &&
    isOptionalString(value.blocked_agent_id)
  );
}

function toUrl(base: string, path: string): URL | undefined {
  try {
    return new URL(path, base);
  } catch {
    return undefined;
  }
}

// Confirms the payload carries the fields mapRuntimeTaskTeamStateResponse
// dereferences, so a malformed response becomes a visible failure instead of a
// thrown error or fabricated empty state.
function isTaskTeamStateResponse(value: unknown): value is RuntimeTaskTeamStateResponse {
  if (!isRecord(value)) {
    return false;
  }
  if (
    typeof value.task_id !== "string" ||
    typeof value.project !== "string" ||
    typeof value.status !== "string" ||
    typeof value.summary !== "string"
  ) {
    return false;
  }
  if (
    !Array.isArray(value.eligible_workers) ||
    !value.eligible_workers.every(isTaskTeamWorkerResponse)
  ) {
    return false;
  }
  if (!isLifecycleReadinessResponse(value.lifecycle_readiness)) {
    return false;
  }
  if (!isWakeReadinessResponse(value.wake_readiness)) {
    return false;
  }
  if (value.lease !== undefined && value.lease !== null && !isTaskClaimResponse(value.lease)) {
    return false;
  }
  if (
    value.latest_action_request !== undefined &&
    value.latest_action_request !== null &&
    !isLatestTaskActionResponse(value.latest_action_request)
  ) {
    return false;
  }
  if (
    value.latest_review_verdict !== undefined &&
    value.latest_review_verdict !== null &&
    !isLatestReviewVerdictResponse(value.latest_review_verdict)
  ) {
    return false;
  }
  return true;
}

function describeUnreachable(outcome: HttpOutcome): string {
  switch (outcome.kind) {
    case "timeout":
      return "the request timed out";
    case "network-error":
      return outcome.detail;
    case "http-error":
      return `the Runtime returned HTTP ${outcome.status}`;
    case "non-json":
      return `the Runtime returned a non-JSON response (HTTP ${outcome.status})`;
    case "ok":
      return "the Runtime responded";
  }
}

function interpretAuthOutcome(outcome: HttpOutcome): RuntimeAuthResult {
  switch (outcome.kind) {
    case "ok": {
      if (!isRecord(outcome.json)) {
        return { kind: "error", detail: "Runtime returned an unexpected identity payload." };
      }
      const agentId =
        readString(outcome.json, "effective_agent_id") ??
        readString(outcome.json, "authenticated_agent_id");
      if (agentId === undefined) {
        return { kind: "error", detail: "Runtime identity payload had no agent id." };
      }
      return { kind: "resolved", agentId };
    }
    case "http-error":
      return isUnauthorizedStatus(outcome.status)
        ? { kind: "unauthorized" }
        : { kind: "error", detail: `Runtime identity check failed (HTTP ${outcome.status}).` };
    case "non-json":
      return { kind: "error", detail: "Runtime identity response was not JSON." };
    case "timeout":
      return { kind: "error", detail: "Runtime identity check timed out." };
    case "network-error":
      return { kind: "error", detail: outcome.detail };
  }
}

function interpretTaskOutcome(outcome: HttpOutcome, taskId: string): TaskFallbackOutcome {
  switch (outcome.kind) {
    case "ok": {
      const eventId = isRecord(outcome.json) ? readString(outcome.json, "event_id") : undefined;
      if (eventId === undefined) {
        return { kind: "failed", detail: "Runtime accepted the task but returned no event id." };
      }
      return { kind: "created", taskId, eventId };
    }
    case "http-error":
      return isUnauthorizedStatus(outcome.status)
        ? { kind: "unauthorized" }
        : {
            kind: "failed",
            detail: `Runtime rejected the task (HTTP ${outcome.status}): ${outcome.body}`,
          };
    case "non-json":
      return { kind: "failed", detail: "Runtime task response was not JSON." };
    case "timeout":
      return { kind: "unreachable", detail: "the request timed out" };
    case "network-error":
      return { kind: "unreachable", detail: outcome.detail };
  }
}

// Maps a task-team-state HTTP outcome into a typed, UI-safe linked-task result.
function interpretTeamStateOutcome(outcome: HttpOutcome): LinkedTaskOutcome {
  switch (outcome.kind) {
    case "ok":
      if (!isTaskTeamStateResponse(outcome.json)) {
        return { kind: "failed", detail: "the Runtime returned an unexpected task-team-state payload" };
      }
      return {
        kind: "ok",
        visibility: toLinkedTaskVisibility(mapRuntimeTaskTeamStateResponse(outcome.json)),
      };
    case "http-error":
      if (isUnauthorizedStatus(outcome.status)) {
        return { kind: "unauthorized" };
      }
      if (isNotFoundStatus(outcome.status)) {
        return { kind: "no-data" };
      }
      return { kind: "failed", detail: `the Runtime returned HTTP ${outcome.status}` };
    case "non-json":
      return { kind: "failed", detail: `the Runtime returned a non-JSON response (HTTP ${outcome.status})` };
    case "timeout":
      return { kind: "unreachable", detail: "the request timed out" };
    case "network-error":
      return { kind: "unreachable", detail: outcome.detail };
  }
}

async function resolveAuth(base: string, token: string): Promise<RuntimeAuthResult> {
  const url = toUrl(base, RUNTIME_AUTH_RESOLVE_PATH);
  if (url === undefined) {
    return { kind: "error", detail: "Invalid Runtime URL." };
  }
  return interpretAuthOutcome(await getJson(url, token));
}

// A small adapter over the published Runtime HTTP paths. It performs only the
// surfaces this client needs: liveness, readiness, identity resolution,
// recording a task through the public tasks contract, and reading one task's
// team state. It never imports Runtime service internals and never calls other
// Datacore services directly.
export class RuntimeClientAdapter {
  async probeConnection(): Promise<RuntimeConnection> {
    const config = readDatacoreConfig();
    if (config.runtimeUrl.length === 0) {
      return { kind: "not-configured" };
    }
    const healthUrl = toUrl(config.runtimeUrl, RUNTIME_HEALTH_PATH);
    if (healthUrl === undefined) {
      return { kind: "invalid-url", detail: `${config.runtimeUrl} is not a valid URL.` };
    }
    const health = await getJson(healthUrl);
    if (health.kind !== "ok") {
      return {
        kind: "unreachable",
        url: config.runtimeUrl,
        detail: describeUnreachable(health),
      };
    }
    const readiness = await this.probeReadiness(config.runtimeUrl);
    const token = readRuntimeToken();
    const auth: RuntimeAuthResult =
      token === undefined ? { kind: "no-token" } : await resolveAuth(config.runtimeUrl, token);
    return { kind: "reachable", url: config.runtimeUrl, readiness, auth };
  }

  async createChatRequestTask(input: {
    readonly source: string;
    readonly prompt: string;
    readonly context: ChatContextState;
    readonly attachment: ChatRequestAttachment;
    readonly memory: ChatRequestMemory;
  }): Promise<TaskFallbackOutcome> {
    const config = readDatacoreConfig();
    if (config.project.length === 0) {
      return { kind: "missing-project" };
    }
    const token = readRuntimeToken();
    if (token === undefined) {
      return { kind: "no-token" };
    }
    const url = toUrl(config.runtimeUrl, RUNTIME_TASKS_PATH);
    if (url === undefined) {
      return { kind: "failed", detail: `${config.runtimeUrl} is not a valid URL.` };
    }
    const body = buildChatRequestTaskBody({
      project: config.project,
      source: input.source,
      prompt: input.prompt,
      context: input.context,
      attachment: input.attachment,
      memory: input.memory,
    });
    return interpretTaskOutcome(await postJson(url, body, token), body.task_id);
  }

  // Reads read-only team/lifecycle state for one chat-created task through the
  // published task-team-state contract, scoped by task_id and project. Returns
  // a typed outcome; never returns empty success-shaped data.
  async getLinkedTaskVisibility(input: {
    readonly taskId: string;
    readonly project: string;
  }): Promise<LinkedTaskOutcome> {
    if (input.project.length === 0) {
      return { kind: "missing-project" };
    }
    const config = readDatacoreConfig();
    if (config.runtimeUrl.length === 0) {
      return { kind: "unreachable", detail: "the Runtime is not configured" };
    }
    const token = readRuntimeToken();
    if (token === undefined) {
      return { kind: "no-token" };
    }
    const url = toUrl(config.runtimeUrl, RUNTIME_TASK_TEAM_STATE_PATH);
    if (url === undefined) {
      return { kind: "failed", detail: `${config.runtimeUrl} is not a valid URL.` };
    }
    url.searchParams.set("task_id", input.taskId);
    url.searchParams.set("project", input.project);
    return interpretTeamStateOutcome(await getJson(url, token));
  }

  private async probeReadiness(base: string): Promise<RuntimeReadiness> {
    const url = toUrl(base, RUNTIME_READY_PATH);
    if (url === undefined) {
      return "degraded";
    }
    const outcome = await getJson(url);
    if (
      outcome.kind === "ok" &&
      isRecord(outcome.json) &&
      outcome.json.status === READY_STATUS_OK
    ) {
      return "ready";
    }
    return "degraded";
  }
}
