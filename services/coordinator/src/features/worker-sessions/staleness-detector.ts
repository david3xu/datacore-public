import { errorMessageOrFallback } from "@datacore/workspace-tooling/error-message";
import { log } from "../../platform/logging/index.js";
import type {
  RuntimeClient,
  RuntimeWorkerSession,
} from "../../runtime/client.js";

const WORKER_SESSION_EVENT_TYPE = "worker_session";
const STALENESS_ACTIVE_STATE = "active";
const STALENESS_TARGET_STATE = "stale";
const MILLIS_PER_SECOND = 1000;

export interface WorkerSessionStalenessDetectorOptions {
  readonly enabled: boolean;
  /**
   * Optional clock for tests. Defaults to `Date.now`. The clock is
   * used only to compute the age of a session's `lastUsedAt` against
   * the threshold; the timestamp written into the emitted event still
   * comes from `new Date().toISOString()` at write time so wall-clock
   * vs injected clock stay separable.
   */
  readonly nowMs?: () => number;
  readonly project: string;
  /**
   * How many active sessions to scan per tick. Mirrors the watchdog's
   * scan limit so the two ticks have comparable cost profiles.
   */
  readonly scanLimit: number;
  /**
   * Age (in seconds) past which an `active` session whose
   * `lastUsedAt` has not been refreshed is considered stale. Sessions
   * younger than this window are left alone; sessions that already
   * read as `closed` or `stale` from the projection are skipped via
   * the `state=active` filter on the read query.
   */
  readonly stalenessAfterSeconds: number;
}

export interface WorkerSessionStalenessDetectorResult {
  readonly enabled: boolean;
  readonly markedCount: number;
  readonly scannedCount: number;
}

/**
 * Coordinator-side producer of `worker_session(state="stale")` events.
 * Complement to the existing consumer (`WorkerSessionWatchdog`), which
 * requeues tasks for recovery once a session has been marked stale.
 *
 * Together they form a closed loop:
 *
 *   1. A worker is dispatched and writes `worker_session(state=active)`
 *      (resumed sessions via the bridge wrapper trap on cf9e712 also
 *      write `state=closed` on clean exit).
 *   2. If the active session's `lastUsedAt` is not refreshed within
 *      `stalenessAfterSeconds`, this detector writes
 *      `worker_session(state=stale)` so the projection's latest view
 *      flips to stale.
 *   3. `WorkerSessionWatchdog` reads `state=stale` sessions for
 *      in-progress tasks and requeues them for recovery.
 *
 * Before this detector existed, step 2 had to be performed manually
 * via the admin CLI, so the watchdog's recovery path was dormant in
 * production. That gap was called out in the dispatch-flow audit at
 * `docs/working-notes/2026-05-28-dispatch-flow-end-to-end-walk.md`
 * section 8.
 */
export class WorkerSessionStalenessDetector {
  constructor(
    private readonly runtimeClient: RuntimeClient,
    private readonly options: WorkerSessionStalenessDetectorOptions,
  ) {}

  async scheduleOnce(): Promise<WorkerSessionStalenessDetectorResult> {
    if (!this.options.enabled) {
      return { enabled: false, markedCount: 0, scannedCount: 0 };
    }

    const activeSessions = await this.runtimeClient.listWorkerSessions({
      limit: this.options.scanLimit,
      project: this.options.project,
      state: STALENESS_ACTIVE_STATE,
    });

    const nowMs = (this.options.nowMs ?? Date.now)();
    const thresholdMs = this.options.stalenessAfterSeconds * MILLIS_PER_SECOND;

    let markedCount = 0;
    for (const session of activeSessions) {
      try {
        if (!this.isSessionStale(session, nowMs, thresholdMs)) {
          continue;
        }
        await this.markStale(session, nowMs);
        markedCount += 1;
      } catch (error) {
        log.warn("worker_session_staleness_mark_failed", {
          error: errorMessageOrFallback(error, "unknown staleness failure"),
          owner_agent: session.ownerAgent,
          project: session.project,
          task_id: session.taskId,
          tool: session.tool,
          worker_session_event_id: session.eventId,
        });
      }
    }

    return {
      enabled: true,
      markedCount,
      scannedCount: activeSessions.length,
    };
  }

  private isSessionStale(
    session: RuntimeWorkerSession,
    nowMs: number,
    thresholdMs: number,
  ): boolean {
    // Defensive: skip sessions whose lastUsedAt cannot be parsed. The
    // projection guarantees lastUsedAt is a non-empty ISO timestamp on
    // every emitted event (Runtime's worker_session schema marks it
    // required), but malformed payloads from non-Runtime writers would
    // otherwise NaN-compare into truthy and produce spurious staleness.
    const lastUsedMs = Date.parse(session.lastUsedAt);
    if (Number.isNaN(lastUsedMs)) {
      return false;
    }
    const ageMs = nowMs - lastUsedMs;
    return ageMs > thresholdMs;
  }

  private async markStale(
    session: RuntimeWorkerSession,
    nowMs: number,
  ): Promise<void> {
    const stalenessTimestamp = new Date(nowMs).toISOString();
    // Preserve identity fields verbatim (project, external_session_id,
    // tool, task_id, opened_at). Bump `last_used_at` to the staleness-
    // detection timestamp so the projection's chronological view
    // reflects when the determination was made, while opened_at still
    // anchors the original session start. resume_supported is preserved
    // from the active view.
    //
    // Runtime treats the forwarded worker as the effective identity, so source
    // must be that same worker. The bearer token remains the Coordinator's and
    // `forwardedAgentId` records the proxy boundary.
    await this.runtimeClient.appendEvent({
      content: `Coordinator marked worker session ${session.externalSessionId} stale for task ${session.taskId ?? "<unscoped>"}.`,
      context: {
        external_session_id: session.externalSessionId,
        last_used_at: stalenessTimestamp,
        opened_at: session.openedAt,
        resume_supported: session.resumeSupported,
        state: STALENESS_TARGET_STATE,
        task_id: session.taskId,
        tool: session.tool,
      },
      forwardedAgentId: session.ownerAgent,
      project: session.project,
      source: session.ownerAgent,
      type: WORKER_SESSION_EVENT_TYPE,
    });

    log.info("worker_session_marked_stale", {
      external_session_id: session.externalSessionId,
      owner_agent: session.ownerAgent,
      prior_event_id: session.eventId,
      prior_last_used_at: session.lastUsedAt,
      project: session.project,
      staleness_timestamp: stalenessTimestamp,
      task_id: session.taskId,
      tool: session.tool,
    });
  }
}
