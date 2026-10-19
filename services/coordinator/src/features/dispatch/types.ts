import type { TaskClaimer } from "../../claimer/service.js";
import type { ObservationOutcome } from "../../audit/observer.js";
import type { CoordinatorTask } from "../../executor/contract.js";
import type { RuntimeTaskTeamState } from "../../runtime/client.js";
import type { TaskRetryState } from "./retry-state.js";
import type { applyLifecycleAction } from "./routing.js";

export interface CoordinatorServiceOptions {
  readonly claimLeaseSeconds: number;
  /** Parsed DATACORE_WORKER_PROJECT_WORKSPACES map for host-bridge preflight. */
  readonly projectWorkspaces?: Readonly<Record<string, string>>;
  /** Wave-1 Gap 5 — see CoordinatorConfig.reworkIterationLimit. */
  readonly reworkIterationLimit?: number;
}

export interface PreparedDispatchContext {
  readonly attempt: number;
  readonly claimLease: NonNullable<Awaited<ReturnType<TaskClaimer["claimTask"]>>["lease"]>;
  readonly coordinatorTask: CoordinatorTask;
  readonly lifecycleAction: ReturnType<typeof applyLifecycleAction>;
  readonly retryState: TaskRetryState;
  readonly teamState: RuntimeTaskTeamState;
}

export interface NonSuccessOutcomeInput {
  readonly claimLease: PreparedDispatchContext["claimLease"];
  readonly coordinatorTask: CoordinatorTask;
  readonly outcome: ObservationOutcome;
  readonly targetAgent: string;
}
