const WORKER_SESSION_STATES = ["active", "closed", "stale"] as const;

export type RuntimeWorkerSessionState = typeof WORKER_SESSION_STATES[number];

const workerSessionStateSet: ReadonlySet<string> = new Set(WORKER_SESSION_STATES);

export function isRuntimeWorkerSessionState(
  value: unknown,
): value is RuntimeWorkerSessionState {
  return typeof value === "string" && workerSessionStateSet.has(value);
}

export interface RuntimeWorkerSessionResponse {
  readonly closed_at?: string | null;
  readonly event_id: string;
  readonly external_session_id: string;
  readonly last_resumed_at?: string | null;
  readonly last_used_at: string;
  readonly opened_at: string;
  readonly owner_agent: string;
  readonly project: string;
  readonly resume_supported: boolean;
  readonly state: RuntimeWorkerSessionState;
  readonly task_id?: string | null;
  readonly tool: string;
  readonly updated_at: string;
}

export interface RuntimeWorkerSession {
  readonly closedAt?: string;
  readonly eventId: string;
  readonly externalSessionId: string;
  readonly lastResumedAt?: string;
  readonly lastUsedAt: string;
  readonly openedAt: string;
  readonly ownerAgent: string;
  readonly project: string;
  readonly resumeSupported: boolean;
  readonly state: RuntimeWorkerSessionState;
  readonly taskId?: string;
  readonly tool: string;
  readonly updatedAt: string;
}

export function mapRuntimeWorkerSessionResponse(
  response: RuntimeWorkerSessionResponse,
): RuntimeWorkerSession {
  return {
    closedAt: response.closed_at ?? undefined,
    eventId: response.event_id,
    externalSessionId: response.external_session_id,
    lastResumedAt: response.last_resumed_at ?? undefined,
    lastUsedAt: response.last_used_at,
    openedAt: response.opened_at,
    ownerAgent: response.owner_agent,
    project: response.project,
    resumeSupported: response.resume_supported,
    state: response.state,
    taskId: response.task_id ?? undefined,
    tool: response.tool,
    updatedAt: response.updated_at,
  };
}
