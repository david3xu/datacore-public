import type { TaskStatus } from "@datacore/lifecycle-vocabulary";

export type Scope =
  | "events:read"
  | "events:write"
  | "forward_identity"
  | "tasks:read"
  | "tasks:write";

export type MockRuntimeCurrentSourceStatus = "current-source" | "drifted" | "unknown";

export interface MockRuntimeCurrentSource {
  readonly diagnostic?: string;
  readonly image?: string;
  readonly status: MockRuntimeCurrentSourceStatus;
  readonly version: string;
}

export interface AgentRecord {
  readonly agentId: string;
  readonly scopes: ReadonlySet<Scope>;
  readonly token: string;
}

export interface AuthIdentity {
  readonly authenticatedAgentId: string;
  readonly forwardedAgentId?: string;
  readonly scopes: ReadonlySet<Scope>;
}

export interface StoredEventRecord {
  readonly content: string;
  context?: Record<string, unknown>;
  readonly event_id: string;
  readonly project: string;
  readonly source: string;
  readonly timestamp: string;
  readonly type: string;
}

export interface TaskHistoryEvent {
  readonly content: string;
  readonly context?: Record<string, unknown>;
  readonly event_id: string;
  readonly source: string;
  readonly status: TaskStatus;
  readonly timestamp: string;
  readonly type: string;
}

export interface TaskRecord {
  assigned_to?: string;
  readonly created_at: string;
  readonly events: TaskHistoryEvent[];
  phase?: string;
  readonly project: string;
  review_for?: string;
  rework_of?: string;
  status: TaskStatus;
  summary: string;
  readonly task_id: string;
  task_type?: string;
  updated_at: string;
}

export interface LeaseRecord {
  readonly claimed_at: string;
  readonly claimant_agent_id: string;
  readonly expires_at: string;
  readonly lease_id: string;
  readonly project: string;
  released_at?: string;
  readonly task_id: string;
  readonly task_type?: string;
}

export interface StartMockRuntimeServerInput {
  readonly defaultProject: string;
  readonly httpApiKey: string;
  readonly httpPort: number;
  readonly runtimeCurrentSource?: MockRuntimeCurrentSource;
  readonly runtimeCurrentSourceGateProjects?: readonly string[];
  readonly taskEvidenceGateProjects: readonly string[];
}

export interface CreateAgentInput {
  readonly agentId: string;
  readonly scopes: readonly Scope[];
}
