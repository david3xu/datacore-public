import type { McpToolBundle } from "@datacore/runtime-contracts/role-skills";

export type { McpToolBundle };

export interface CoordinatorTask {
  readonly assignedTo?: string;
  readonly context?: Record<string, unknown>;
  readonly phase?: string;
  readonly project: string;
  readonly summary: string;
  readonly taskId: string;
  readonly taskType?: string;
}

export type SessionPolicy = "new_session" | "resume_if_possible";

/**
 * Executor tier — coarse-grained capability/cost class used by the router
 * to honour task-level dispatch hints like `prefer_lean`.
 *
 * Profiles declare `tier: "lean"` to indicate they wrap a small, bounded
 * model suitable for short single-shot tasks (classify, summarize,
 * extract, evidence-check) where lower latency and cost matter more than
 * model breadth. Profiles WITHOUT a declared tier are treated as
 * standard-tier and remain the default routing target.
 *
 * Kept as a closed string union (single member today) so adding new
 * tiers later (`"premium"`, `"specialist"`, etc.) is a type-checked
 * extension rather than a stringly-typed mutation. P1-1 only ships
 * the `"lean"` tier; other tiers can land alongside their dispatch
 * hint when they have a concrete acceptance.
 */
export type ExecutorTier = "lean";

/**
 * ADR 0027 dispatch selection. `push` spawns the executor command directly, which
 * for bridge-targeting profiles means the wrapper script that curls the bridge.
 * `pull` records a `coordination_dispatch_requested` event for the host worker
 * bridge to claim and spawn instead.
 *
 * The two are mutually exclusive per dispatch: exactly one fires. Selection is
 * per profile rather than global because not all dispatch goes through the bridge,
 * and a single executor config file can mix bridge-targeting and direct-spawn
 * profiles.
 */
export type ExecutorDispatchMode = "push" | "pull";

export type WorkerSessionDispatchMode = "new_session" | "resumed";

export type WorkerSessionFallbackReason =
  | "closed_session"
  | "missing_session"
  | "resume_unsupported"
  | "stale_session";

export interface WorkerSessionDispatch {
  readonly externalSessionId?: string;
  readonly fallbackReason?: WorkerSessionFallbackReason;
  readonly mode: WorkerSessionDispatchMode;
  readonly openedAt?: string;
  readonly recoveryReason?: string;
  readonly sessionEventId?: string;
  readonly tool?: string;
}

export interface CliExecutorProfile {
  readonly command: readonly string[];
  /**
   * ADR 0027: opt in to pull dispatch for this profile. Absent means `push`,
   * preserving existing behaviour for every profile that does not ask for the
   * change, including direct-spawn profiles the bridge was never involved in.
   */
  readonly dispatchMode?: ExecutorDispatchMode;
  readonly envAllowlist: readonly string[];
  readonly executorId: string;
  /**
   * Gap-10: optional default-routing marker for automatic reviewer/worker
   * selection. When more than one profile ties at the maximum specificity
   * for a task with no explicit selector (no assigned agent and no
   * `context.executor_profile_id`) — e.g. an auto-created review task — the
   * single profile in that tie-group marked `isDefault: true` is selected.
   * Zero or more-than-one default in the tie-group keeps routing ambiguous
   * and the router fails loud (AmbiguousRouteError), preserving the
   * explicit-or-fail contract. Explicit selection always wins because it
   * narrows the match set before this tie-break runs.
   */
  readonly isDefault?: boolean;
  readonly maxParallelism: number;
  readonly mcpToolBundles: readonly McpToolBundle[];
  readonly mode: "cli";
  readonly phases?: readonly string[];
  readonly projects?: readonly string[];
  readonly retryBudget: number;
  readonly sessionPolicy: SessionPolicy;
  readonly targetAgent: string;
  readonly taskTypes?: readonly string[];
  /**
   * P1-1: optional tier classification. When set to "lean", this profile
   * becomes eligible for dispatch when a task carries
   * `context.prefer_lean: true`. Absent = standard tier (default
   * routing target).
   */
  readonly tier?: ExecutorTier;
  readonly timeoutSeconds: number;
  readonly workerTool?: string;
  readonly workingDirectory?: string;
}

export type ExecutorProfile = CliExecutorProfile;

export interface ExecutorResult {
  readonly completedAt: string;
  readonly durationMs: number;
  readonly exitCode: number;
  readonly executorId: string;
  readonly failureDetail?: string;
  readonly failureClass?: string;
  readonly startedAt: string;
  readonly stderr: string;
  readonly stdout: string;
  readonly targetAgent: string;
  readonly taskId: string;
  readonly timedOut: boolean;
}
