import type {
  claimDispatchIntent,
  listUnclaimedDispatchIntents,
  recordDispatchIntentSpawnAttempt,
} from "@datacore/worker-runtime";
import type { readWorkerTaskDispatchState } from "@datacore/worker-runtime";
import type { AgentSessionIdReader } from "./session";

export interface DispatchIntentPollerConfig {
  readonly enabled: boolean;
  readonly intervalMs: number;
  readonly project?: string;
  readonly runtimeToken: string;
  readonly runtimeUrl: string;
  /** Identity that authors outcomes; it must match the bearer token identity. */
  readonly sourceAgentId: string;
  /** Optional worker allowlist for bridges sharing one Runtime project. */
  readonly servedAgents?: readonly string[];
}

export interface DispatchIntentRecord {
  readonly context: Record<string, unknown>;
  readonly eventId: string;
  readonly project: string;
}

export type PollOutcome =
  | { readonly kind: "disabled" }
  | { readonly kind: "idle" }
  | { readonly kind: "claim_conflict"; readonly intentId: string }
  | { readonly kind: "malformed"; readonly eventId: string }
  | { readonly kind: "stale_intent"; readonly intentId: string; readonly reason: string }
  | { readonly kind: "task_state_unavailable"; readonly intentId: string }
  | { readonly kind: "spawned"; readonly intentId: string }
  | { readonly kind: "spawn_failed"; readonly intentId: string }
  | { readonly kind: "transport_error" };

/** What `launch` can tell the poller about the process it just started. */
export interface LaunchReport {
  readonly log_path?: string;
  readonly reasoning_effort?: string;
  readonly worker_session_id?: string;
}

export interface DispatchIntentPollerDeps {
  readonly appendOutcomeEvent: (input: {
    readonly context: Record<string, unknown>;
    readonly content: string;
    readonly project: string;
    readonly type: "coordination_dispatched" | "coordination_failed";
  }) => Promise<void>;
  readonly claim?: typeof claimDispatchIntent;
  readonly config: DispatchIntentPollerConfig;
  readonly launch: (
    payload: Record<string, unknown>,
    dispatchOutcomeRecorded: Promise<void>,
  ) => LaunchReport | void;
  readonly list?: typeof listUnclaimedDispatchIntents;
  readonly readAgentSessionId?: AgentSessionIdReader;
  readonly recordAttempt?: typeof recordDispatchIntentSpawnAttempt;
  readonly readTaskDispatchState?: typeof readWorkerTaskDispatchState;
}
