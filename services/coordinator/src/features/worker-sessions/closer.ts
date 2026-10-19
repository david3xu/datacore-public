import { log } from "../../platform/logging/index.js";
import type { RuntimeClient } from "../../runtime/client.js";

const WORKER_SESSION_EVENT_TYPE = "worker_session";

export interface WorkerSessionCloseInput {
  /** When the worker process exited (ISO timestamp from ExecutorResult.completedAt). */
  readonly closedAt: string;
  readonly project: string;
  /** The executor profile's workerTool. */
  readonly tool: string;
  /** The executor profile's targetAgent — used to narrow the session query. */
  readonly targetAgent: string;
  /** Task ID passed through to the close event context when available. */
  readonly taskId?: string;
}

/**
 * Closes the active worker session for a new-session dispatch after
 * the worker process exits.
 *
 * Flow:
 *   1. Worker dispatched with mode="new_session".
 *   2. Worker process starts, emits worker_session(state="active") via Runtime.
 *   3. Worker process exits (any exit code).
 *   4. Coordinator calls closeAfterNewSessionDispatch() here.
 *   5. We query Runtime for the active session and emit worker_session(state="closed").
 *
 * This is best-effort: errors are logged but not propagated so a
 * close failure cannot interfere with dispatch observation or retry logic.
 *
 * Design mirrors WorkerSessionStalenessDetector (staleness-detector.ts): the
 * Coordinator token forwards the worker identity and the event source is that
 * effective worker identity, as Runtime requires.
 */
export class WorkerSessionCloser {
  constructor(private readonly runtimeClient: RuntimeClient) {}

  async closeAfterNewSessionDispatch(input: WorkerSessionCloseInput): Promise<void> {
    const sessions = await this.runtimeClient.listWorkerSessions({
      limit: 1,
      ownerAgent: input.targetAgent,
      project: input.project,
      state: "active",
      tool: input.tool,
    });

    const session = sessions[0];
    if (!session) {
      log.info("worker_session_closer_no_active_session", {
        project: input.project,
        target_agent: input.targetAgent,
        tool: input.tool,
      });
      return;
    }

    await this.runtimeClient.appendEvent({
      content: `Coordinator closed worker session ${session.externalSessionId} after process exit.`,
      context: {
        external_session_id: session.externalSessionId,
        last_used_at: input.closedAt,
        opened_at: session.openedAt,
        resume_supported: session.resumeSupported,
        state: "closed",
        tool: session.tool,
        closed_at: input.closedAt,
        ...(session.taskId ? { task_id: session.taskId } : {}),
      },
      forwardedAgentId: session.ownerAgent,
      project: session.project,
      source: session.ownerAgent,
      type: WORKER_SESSION_EVENT_TYPE,
    });

    log.info("worker_session_closed_after_exit", {
      closed_at: input.closedAt,
      external_session_id: session.externalSessionId,
      owner_agent: session.ownerAgent,
      prior_event_id: session.eventId,
      project: session.project,
      task_id: session.taskId,
      tool: session.tool,
    });
  }
}
