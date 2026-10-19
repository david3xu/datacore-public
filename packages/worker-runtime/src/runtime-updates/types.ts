import type { ReviewVerdict } from "@datacore/lifecycle-vocabulary";

export interface UpdateTaskFromPayloadFileInput {
  readonly forwardedAgentId?: string;
  readonly payloadFile: string;
  readonly runtimeToken: string;
  readonly runtimeUrl: string;
  readonly taskId: string;
}

export interface RecordReviewVerdictInput {
  readonly content: string;
  readonly evidence?: readonly string[];
  readonly forwardedAgentId?: string;
  readonly project: string;
  readonly runtimeToken: string;
  readonly runtimeUrl: string;
  readonly source: string;
  readonly taskId: string;
  readonly verdict: ReviewVerdict;
}

export interface AppendWorkerSessionEventInput {
  /**
   * Only used when `state === "closed"`. Defaults to the current ISO
   * timestamp at write time. Surfaces in the event context as `closed_at`.
   */
  readonly closedAt?: string;
  readonly content: string;
  readonly externalSessionId: string;
  /** Effective identity when a bridge or coordinator token authors the write. */
  readonly forwardedAgentId?: string;
  readonly lastUsedAt: string;
  readonly openedAt: string;
  readonly project: string;
  /** When true, `last_resumed_at` is set to `last_used_at`. */
  readonly resumed: boolean;
  /** Defaults to true to retain the historical Codex resume behavior. */
  readonly resumeSupported?: boolean;
  readonly runtimeToken: string;
  readonly runtimeUrl: string;
  readonly source: string;
  /** Workers write active/closed; the bridge observer can also write stale. */
  readonly state?: "active" | "closed" | "stale";
  /** Only used when `state === "stale"`. */
  readonly staleReason?: string;
  readonly taskId: string;
  readonly tool: string;
}
