import {
  DISPATCH_FAILURE_CLASS,
  isRunnableTaskStatus,
  isTaskStatus,
} from "@datacore/lifecycle-vocabulary";
import {
  claimDispatchIntent,
  listUnclaimedDispatchIntents,
  readWorkerTaskDispatchState,
  recordDispatchIntentSpawnAttempt,
} from "@datacore/worker-runtime";
import { createComponentLogger } from "@datacore/workspace-tooling/structured-log";
import { arrayOrEmpty } from "@datacore/workspace-tooling/json";
import { readIntent, requiredContextString, selectIntent } from "./intent";
import { readAgentSessionId } from "./session";
import type {
  DispatchIntentPollerDeps,
  LaunchReport,
  PollOutcome,
} from "./types";

/**
 * Dispatch intent poller (ADR 0027, ADR 0025 item C1).
 *
 * The bridge pulls work from Runtime instead of receiving pushed `POST /dispatch`
 * calls, so it needs no inbound address and works behind NAT with a hosted
 * Coordinator.
 *
 * Ordering is deliberate and fail closed:
 *
 *   claim -> record spawn attempt -> spawn -> author outcome
 *
 * The attempt is recorded BEFORE spawning. If this process dies between the two,
 * Runtime shows a claimed intent with a recorded attempt and no outcome, which
 * wedges the task for an operator to inspect. Recording after spawning would lose
 * the evidence that a worker may already be running, and losing that evidence is
 * the only way a future re-claim path could double-spawn. Under ADR 0027 a missed
 * dispatch is strictly preferable to two workers on one git worktree.
 *
 * One intent per tick, never a drain. Each intent spawns a real OS process against
 * a real worktree, so the tick interval is the concurrency bound. Draining a queue
 * would spawn an unbounded burst.
 */

const log = createComponentLogger("host-worker-bridge");

const POLL_INTENT_LIMIT = 1;
// A bridge that declares its served agents must look past intents addressed to
// other bridges' workers; with a one-row window a foreign intent at the head of
// the queue would starve it. Well under the list endpoint's ceiling.
const SERVED_AGENTS_POLL_INTENT_LIMIT = 20;
const HTTP_CONFLICT = 409;

/**
 * Process at most one eligible intent, preserving claim-before-spawn ordering.
 */
export async function pollOnceForDispatchIntent(
  deps: DispatchIntentPollerDeps,
): Promise<PollOutcome> {
  if (!deps.config.enabled) {
    return { kind: "disabled" };
  }

  let listed;
  try {
    listed = await (deps.list ?? listUnclaimedDispatchIntents)({
      limit: deps.config.servedAgents === undefined
        ? POLL_INTENT_LIMIT
        : SERVED_AGENTS_POLL_INTENT_LIMIT,
      project: deps.config.project,
      runtimeToken: deps.config.runtimeToken,
      runtimeUrl: deps.config.runtimeUrl,
    });
  } catch (error) {
    log.warn("dispatch_intent_poll_list_failed", {
      error: error instanceof Error ? error.message : "unknown list failure",
    });
    return { kind: "transport_error" };
  }

  const body = listed.body as { readonly intents?: unknown } | null;
  const rows = arrayOrEmpty(body?.intents);
  if (rows.length === 0) {
    return { kind: "idle" };
  }

  const intent = selectIntent(rows, deps.config.servedAgents);
  if (intent === undefined) {
    // Work exists, none of it for this bridge's agents. Another bridge owns it.
    return { kind: "idle" };
  }

  if (intent === null) {
    log.warn("dispatch_intent_poll_row_unreadable", {});
    return { kind: "malformed", eventId: "unknown" };
  }

  const intentId = requiredContextString(intent.context, "intent_id");
  const agentId = requiredContextString(intent.context, "target_agent");
  const taskId = requiredContextString(intent.context, "work_id");
  const summary = requiredContextString(intent.context, "summary");
  if (!intentId || !agentId || !taskId || !summary) {
    // Do not claim an intent we cannot act on. Claims are permanent, so claiming
    // a malformed intent would wedge it for no reason.
    log.warn("dispatch_intent_poll_intent_incomplete", {
      event_id: intent.eventId,
      has_agent: agentId !== null,
      has_intent_id: intentId !== null,
      has_summary: summary !== null,
      has_task: taskId !== null,
    });
    return { kind: "malformed", eventId: intent.eventId };
  }

  let claimStatus: number;
  try {
    const claimed = await (deps.claim ?? claimDispatchIntent)({
      intentId,
      project: intent.project,
      runtimeToken: deps.config.runtimeToken,
      runtimeUrl: deps.config.runtimeUrl,
    });
    claimStatus = claimed.status;
  } catch (error) {
    log.warn("dispatch_intent_poll_claim_failed", {
      error: error instanceof Error ? error.message : "unknown claim failure",
      intent_id: intentId,
    });
    return { kind: "transport_error" };
  }

  if (claimStatus === HTTP_CONFLICT) {
    // Someone else holds it. Skip rather than wait: claims are never reassigned.
    return { kind: "claim_conflict", intentId };
  }

  // An intent can sit in Runtime after its task was failed or completed. The
  // claim endpoint only prevents two bridges from consuming the same event; it
  // does not assert that the task's lease is still current. Revalidate both
  // immediately before recording/spawning, and fail closed on an unreadable
  // Runtime response.
  let taskState: Awaited<ReturnType<typeof readWorkerTaskDispatchState>>;
  try {
    taskState = await (deps.readTaskDispatchState ?? readWorkerTaskDispatchState)(
      intent.project,
      taskId,
      {
        runtimeToken: deps.config.runtimeToken,
        runtimeUrl: deps.config.runtimeUrl,
      },
    );
  } catch {
    taskState = undefined;
  }
  if (!taskState) {
    log.warn("dispatch_intent_poll_task_state_unavailable", {
      intent_id: intentId,
      task_id: taskId,
    });
    return { kind: "task_state_unavailable", intentId };
  }
  const expectedLeaseId = requiredContextString(intent.context, "lease_id");
  const staleReason = !isTaskStatus(taskState.status)
    || !isRunnableTaskStatus(taskState.status)
    ? `task status ${taskState.status} is outside the runnable lane`
    : taskState.project !== intent.project || taskState.taskId !== taskId
    ? "Runtime returned a different task identity"
    : expectedLeaseId === null || taskState.leaseId !== expectedLeaseId
    ? "dispatch lease is no longer the active Runtime lease"
    : undefined;
  if (staleReason) {
    log.warn("dispatch_intent_poll_stale_intent", {
      intent_id: intentId,
      reason: staleReason,
      task_id: taskId,
      task_status: taskState.status,
    });
    return { kind: "stale_intent", intentId, reason: staleReason };
  }

  const payload: Record<string, unknown> = {
    agent_id: agentId,
    project: intent.project,
    summary,
    task_id: taskId,
    // Forwarded so the bridge-side dispatch-failure guard can author a
    // coordination_failed that Runtime will actually accept: its context schema
    // requires attempt, executor_id and lease_id, and only the intent carries
    // them. Without these the guard's write is rejected, and because the write
    // helper reports status rather than throwing, the rejection used to look like
    // a success.
    attempt: intent.context.attempt,
    executor_id: intent.context.executor_id,
    lease_id: intent.context.lease_id,
  };
  const taskComplexity = requiredContextString(
    intent.context,
    "task_complexity",
  );
  if (taskComplexity) {
    payload.task_complexity = taskComplexity;
  }
  const workspace = requiredContextString(
    intent.context,
    "workspace",
  );
  if (workspace) {
    payload.workspace = workspace;
  }

  // Record the attempt BEFORE spawning. See the ordering note at the top: losing
  // this record is the only path to a future double spawn.
  try {
    await (deps.recordAttempt ?? recordDispatchIntentSpawnAttempt)({
      intentId,
      runtimeToken: deps.config.runtimeToken,
      runtimeUrl: deps.config.runtimeUrl,
    });
  } catch (error) {
    log.warn("dispatch_intent_poll_attempt_record_failed", {
      error: error instanceof Error ? error.message : "unknown record failure",
      intent_id: intentId,
    });
    // Refuse to spawn without the attempt recorded. The intent stays claimed and
    // becomes an operator concern, which is the fail-closed outcome.
    return { kind: "transport_error" };
  }

  let markDispatchOutcomeRecorded!: () => void;
  const dispatchOutcomeRecorded = new Promise<void>((resolve) => {
    markDispatchOutcomeRecorded = resolve;
  });
  let launched: LaunchReport | void;
  try {
    launched = deps.launch(payload, dispatchOutcomeRecorded);
  } catch (error) {
    markDispatchOutcomeRecorded();
    const detail = error instanceof Error ? error.message : "unknown spawn failure";
    log.warn("dispatch_intent_poll_spawn_failed", {
      error: detail,
      intent_id: intentId,
    });
    await appendOutcomeSafely(deps, {
      content: `Host worker bridge failed to spawn task ${taskId}: ${detail}`,
      context: {
        attempt: intent.context.attempt,
        executor_id: intent.context.executor_id,
        failure_class: DISPATCH_FAILURE_CLASS.hostWorkerBridgeSpawnFailed,
        failure_detail: detail,
        intent_id: intentId,
        lease_id: intent.context.lease_id,
        target_agent: agentId,
        work_id: taskId,
        work_kind: "task",
      },
      project: intent.project,
      type: "coordination_failed",
    });
    return { kind: "spawn_failed", intentId };
  }

  try {
    // The CLI session id can take several seconds to appear in its run log.
    // Keep the failure watchdog behind this outcome attempt so a fast worker
    // exit cannot be recorded before its dispatch event.
    const runLogPath = typeof launched?.log_path === "string" ? launched.log_path : undefined;
    let agentSessionId: string | undefined;
    if (runLogPath !== undefined) {
      try {
        agentSessionId = await (deps.readAgentSessionId ?? readAgentSessionId)(runLogPath);
      } catch (error) {
        log.warn("dispatch_intent_poll_agent_session_lookup_failed", {
          error: error instanceof Error ? error.message : "unknown session lookup failure",
          intent_id: intentId,
          task_id: taskId,
        });
      }
    }

    await appendOutcomeSafely(deps, {
      content: `Host worker bridge spawned task ${taskId} for ${agentId}.`,
      context: {
        ...(agentSessionId ? { agent_session_id: agentSessionId } : {}),
        attempt: intent.context.attempt,
        executor_id: intent.context.executor_id,
        intent_id: intentId,
        lease_id: intent.context.lease_id,
        target_agent: agentId,
        ...(runLogPath ? { worker_run_log: runLogPath } : {}),
        ...(launched?.reasoning_effort ? { reasoning_effort: launched.reasoning_effort } : {}),
        ...(launched?.worker_session_id ? { worker_session_id: launched.worker_session_id } : {}),
        work_id: taskId,
        work_kind: "task",
      },
      project: intent.project,
      type: "coordination_dispatched",
    });
  } finally {
    markDispatchOutcomeRecorded();
  }

  return { kind: "spawned", intentId };
}

/**
 * The worker is already spawned by this point, so a failed outcome write must not
 * throw back into the tick. It is logged distinctly instead: the escalation
 * watchdog already handles a task with no progress, and re-spawning to "fix" a
 * bookkeeping failure would be the double-spawn this design exists to prevent.
 */
async function appendOutcomeSafely(
  deps: DispatchIntentPollerDeps,
  input: {
    readonly content: string;
    readonly context: Record<string, unknown>;
    readonly project: string;
    readonly type: "coordination_dispatched" | "coordination_failed";
  },
): Promise<void> {
  try {
    await deps.appendOutcomeEvent(input);
  } catch (error) {
    log.warn("dispatch_intent_poll_outcome_write_failed", {
      error: error instanceof Error ? error.message : "unknown append failure",
      intent_id: input.context.intent_id,
      outcome_type: input.type,
    });
  }
}
