// Dispatch payload and session contracts used across bridge dispatch boundaries.
import type { WorkspaceIntent } from "@datacore/lifecycle-vocabulary";

export type SessionDispatchMode = "new_session" | "resumed";
export type TaskComplexity = "routine" | "complex";

/** Reuse boundary for a dispatched worker session. */
export type SessionScope = "task" | "feature" | "project";

export interface DispatchPayload {
  readonly agent_id?: string;
  readonly external_session_id?: string;
  readonly project?: string;
  readonly session_dispatch_mode?: SessionDispatchMode;
  readonly session_opened_at?: string;
  readonly session_scope?: SessionScope;
  readonly summary?: string;
  readonly task_brief_event_id?: string;
  readonly task_complexity?: TaskComplexity;
  readonly task_id?: string;
  readonly workspace?: string;
  readonly workspace_intent?: WorkspaceIntent;
  readonly task_type?: string;
  readonly [key: string]: unknown;
}
