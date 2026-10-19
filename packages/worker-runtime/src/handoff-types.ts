/**
 * A subset of a UsageRecord (T4 cost middleware output) carrying only
 * the fields the orchestrator needs. Decoupled from the middleware's
 * UsageRecord interface so changes there don't ripple here.
 */
export interface UsageRecordSnapshot {
  readonly ts: string;
  readonly request_id: string;
  readonly worker_session_id: string | null;
  readonly input_tokens: number | null;
  readonly output_tokens: number | null;
}

export interface HandoffConfig {
  /**
   * Per-session cumulative-token threshold. When the sum of
   * (input + output) tokens for one worker_session_id crosses this
   * value, the orchestrator fires onHandoffTriggered.
   * Required env: DATACORE_WORKER_TOKEN_CHECKPOINT_THRESHOLD.
   * No hardcoded default — operator picks based on the model's
   * context window and the cost/benefit crossover point.
   */
  readonly thresholdTokens: number;
  /**
   * Path to the JSONL file the cost middleware writes (T4 output).
   * Required env: DATACORE_AUTO_HANDOFF_JSONL_PATH.
   */
  readonly jsonlPath: string;
  /**
   * How often the orchestrator polls the JSONL for new lines (ms).
   * Required env: DATACORE_AUTO_HANDOFF_POLL_INTERVAL_MS.
   * No default — operator picks based on dispatch density.
   */
  readonly pollIntervalMs: number;
  /**
   * Directory the orchestrator writes one handoff JSON file per
   * triggered session to. The file's name is the worker_session_id;
   * its contents are the HandoffTriggerEvent record. The dispatch
   * loop polls this directory for new files and uses them to
   * synthesize the system message for the restarted worker.
   * Optional env: DATACORE_AUTO_HANDOFF_OUTPUT_DIR. When unset, the
   * orchestrator only emits the in-process callback and writes
   * nothing.
   */
  readonly handoffOutputDir: string | null;
  /**
   * Path the orchestrator persists its triggered-session set to.
   * Atomically written after every trigger fire (write to .tmp,
   * rename onto path). Loaded on startup so a restarted orchestrator
   * does not re-fire for sessions whose tokens are still above
   * threshold but already received their handoff.
   * Optional env: DATACORE_AUTO_HANDOFF_STATE_PATH. When unset, the
   * triggered-set lives only in process memory — semantically
   * correct for one process incarnation but loses state on restart.
   */
  readonly statePath: string | null;
  /**
   * Optional env: DATACORE_AUTO_HANDOFF_MAX_TRACKED_SESSIONS. When set,
   * idle sessions are LRU-evicted once the map exceeds this cap.
   */
  readonly maxTrackedSessions: number | null;
}

export interface HandoffTriggerEvent {
  readonly workerSessionId: string;
  readonly cumulativeTokens: number;
  readonly thresholdTokens: number;
  /** Time (ms since epoch) at which the threshold was crossed. */
  readonly triggeredAt: number;
  /** The JSONL record that pushed the session over the threshold. */
  readonly crossingRecord: UsageRecordSnapshot;
  /** Optional legacy summary retained for reading previously written handoff files. */
  readonly summary?: string | null;
  /** Optional legacy structured summary retained for existing handoff files. */
  readonly structured_summary?: HandoffStructuredSummary | null;
}

/** One provenance-bearing entry in a structured handoff summary. */
export interface HandoffStructuredEntry {
  readonly text: string;
  /** Runtime event id this entry was derived from, when known. */
  readonly event_id?: string;
}

/**
 * The Gap-7 structured handoff shape. All four arrays are always
 * present on a non-null value (possibly empty) so consumers never
 * branch on key existence.
 */
export interface HandoffStructuredSummary {
  readonly decisions_made: readonly HandoffStructuredEntry[];
  readonly files_touched: readonly HandoffStructuredEntry[];
  readonly open_questions: readonly HandoffStructuredEntry[];
  readonly next_steps: readonly HandoffStructuredEntry[];
}


export interface TailJsonlDeps {
  readonly sleep?: (ms: number) => Promise<void>;
  readonly readFile?: (path: string) => string;
  readonly statSize?: (path: string) => number;
  /** Called at the start of each poll iteration (ISO-8601). */
  readonly onPoll?: (isoTimestamp: string) => void;
}

export interface TailHandle {
  readonly stop: () => void;
  /** Awaits the tail loop's completion (after stop() is called). */
  readonly done: Promise<void>;
}


export interface OrchestrateHandoffDeps {
  readonly config: HandoffConfig;
  readonly onHandoffTriggered: (event: HandoffTriggerEvent) => void;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
  readonly readFile?: (path: string) => string;
  readonly statSize?: (path: string) => number;
}

/**
 * P1-6 (product-readiness 2026-06-09): point-in-time snapshot of
 * the orchestrator's internal state for the bridge's /metrics
 * endpoint. Returned by OrchestratorHandle.metricsSnapshot().
 *
 * The snapshot is a shallow copy of the closure-captured Map / Set
 * so the caller sees a stable view even if more records arrive
 * mid-render. Sessions count and triggered count are derived from
 * the snapshot, not computed lazily, so a curl /metrics call always
 * sees a consistent (sessionsTracked, handoffsTriggered) pair.
 */

export interface OrchestratorMetricsSnapshot {
  /** True while the tail loop has not been stopped. */
  readonly running: boolean;
  /** ISO-8601 timestamp of the most recent JSONL poll (null before first poll). */
  readonly lastJsonlReadTs: string | null;
  /** ISO-8601 timestamp of the most recent handoff trigger (null if none yet). */
  readonly lastTriggerTs: string | null;
  /** Configured threshold from HandoffConfig.thresholdTokens. */
  readonly thresholdTokens: number;
  /** Count of distinct worker session ids seen since start. */
  readonly sessionsTracked: number;
  /** Count of sessions that have crossed the threshold (= triggered set size). */
  readonly handoffsTriggered: number;
  /** Current per-session cumulative token totals — snapshot copy. */
  readonly sessionTokens: ReadonlyMap<string, number>;
  /** Worker session ids that have already fired a handoff — snapshot copy. */
  readonly triggeredSessionIds: ReadonlySet<string>;
}


/**
 * Handle returned by orchestrateHandoff(), exposing lifecycle control and a
 * point-in-time metrics snapshot without leaking its internal state.
 */
export interface OrchestratorHandle extends TailHandle {
  /** Returns a point-in-time snapshot of orchestrator state. */
  readonly metricsSnapshot: () => OrchestratorMetricsSnapshot;
}
