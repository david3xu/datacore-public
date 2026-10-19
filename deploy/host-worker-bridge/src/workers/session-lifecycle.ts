// Resolve reusable worker sessions and record stale-session state in Runtime.
import {
  appendWorkerSessionEvent,
  listWorkerSessions,
} from "@datacore/worker-runtime";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import { defaultConfig, runtimeLookupTimeoutSecondsFrom, type BridgeConfig } from "../config/bridge";
import { catalogWorkerForAgentId, resolveWorkerIdentity } from "./cli-resolver";
import type { DispatchPayload, SessionDispatchMode, SessionScope } from "../dispatch/types";

export interface WorkerSession {
  readonly external_session_id?: unknown;
  readonly resume_supported?: unknown;
  readonly state?: unknown;
  readonly task_id?: unknown;
  readonly tool?: unknown;
}

export interface WorkerSessionCloseHandles {
  readonly externalSessionId: string;
  readonly openedAt: string;
  readonly project: string;
  readonly source: string;
  readonly taskId: string;
  readonly tool: string;
}

export async function lookupActiveWorkerSession(agentId: string, taskId: string, project: string, scope: SessionScope = "task", config = defaultConfig): Promise<WorkerSession | undefined> {
  if (!config.runtimeUrl || !config.runtimeToken) {
    return undefined;
  }
  const worker = catalogWorkerForAgentId(agentId);
  if (worker?.cli !== "codex") {
    return undefined;
  }
  const expectedTool = worker.cli;

  // Look up by the catalog's official Codex CLI family rather than exact
  // owner_agent. This permits session reuse across supported model aliases
  // within a family and lets Codex resume the existing thread.
  // Codex itself does not care which model alias invoked it — the
  // thread file is keyed by external_session_id, not by alias. The
  // runtime correctly serves multiple sessions per tool family (dedup
  // key is `(project, owner_agent, tool)`); the bridge picks the first
  // matching session newest-first, which is what cross-alias reuse
  // wants.
  //
  // The `task_id` query parameter and the client-side task_id
  // equality filter are applied only when `scope === "task"`. For
  // `feature` / `project` scopes the goal is broader reuse across
  // tasks within the same workspace, so the task_id constraint is
  // dropped entirely. See `SessionScope` and `resolveSessionScope`.
  //
  // Transport lives in @datacore/worker-runtime (listWorkerSessions);
  // the bridge owns only this reuse POLICY (deployTopology boundary).
  const sessions = await listWorkerSessions({
    project,
    runtimeToken: config.runtimeToken,
    runtimeUrl: config.runtimeUrl,
    taskId: scope === "task" ? taskId : undefined,
    timeoutSeconds: config.runtimeLookupTimeoutSeconds ?? runtimeLookupTimeoutSecondsFrom(process.env),
    tool: expectedTool,
  });
  for (const value of sessions) {
    if (!isJsonObject(value)) continue;
    const session = value as WorkerSession;
    if (session.tool !== expectedTool) {
      continue;
    }
    if (!session.resume_supported) {
      continue;
    }
    if (session.state !== "active") {
      continue;
    }
    if (scope === "task" && typeof session.task_id === "string" && session.task_id && session.task_id !== taskId) {
      continue;
    }
    if (typeof session.external_session_id === "string" && session.external_session_id.trim()) {
      return session;
    }
  }
  return undefined;
}

/**
 * Minimal child-exit surface shared by both watchdogs. Tests can pass an
 * EventEmitter-like fake without depending on `ChildProcess`; Node's child
 * process satisfies this interface directly.
 */
export interface ExitObservableChild {
  readonly once: (event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void) => unknown;
}

/**
 * Pure predicate. Returns true when an observed child exit should be
 * treated as a failed-resume signal and the worker_session should be
 * marked stale. Decoupled from the writer + the spawn site so it can
 * be unit-tested without subprocesses.
 *
 * The window defaults to 5000 ms because codex's resume flow either
 * fails fast (the thread file is missing or corrupted, in which case
 * codex exits within ~1-2 seconds) or proceeds normally (in which
 * case the child stays alive for the duration of the task, far past
 * any 5-second mark). A 5-second window catches the fail-fast case
 * without false positives from a legitimately short task.
 *
 * Only `resumed` dispatches qualify: a `new_session` dispatch that
 * exits fast did not lose any session continuity; the existing
 * wrapper trap and coordinator paths handle it.
 *
 * exitCode === 0 is success regardless of signal/elapsed.
 * A non-null signal is treated as failure (the child was killed).
 * exitCode === null with no signal is ambiguous; treat as failure.
 */
export function shouldMarkSessionStale(
  sessionMode: SessionDispatchMode | undefined,
  exitCode: number | null,
  signal: NodeJS.Signals | null,
  elapsedMs: number,
  earlyExitWindowMs = 5000,
): boolean {
  if (sessionMode !== "resumed") {
    return false;
  }
  if (elapsedMs >= earlyExitWindowMs) {
    return false;
  }
  if (exitCode === 0) {
    return false;
  }
  return true;
}

/**
 * POST a `worker_session(state="stale")` event to the Runtime to
 * signal that a resumed dispatch's child exited too fast for the
 * session to be salvageable. Fire-and-forget by design: a Runtime
 * outage during this write must never crash the bridge.
 *
 * Goes through the runtime's events endpoint directly via fetch
 * rather than shelling out to close-worker-session.ts, because the
 * bridge is observing this from a child `exit` event listener and
 * spawning a subprocess from inside that listener adds complexity
 * without buying anything (the helper would just fetch too).
 *
 * The runtime-side helper at
 * `packages/worker-runtime/src/runtime-updates.ts` accepts
 * state="stale" as of commit 29d603c; the schema and storage layer
 * have always accepted it. The Coordinator's worker-session
 * watchdog requeues tasks by filtering for state="stale", so this
 * write directly drives recovery.
 */
export async function writeWorkerSessionStale(
  handles: WorkerSessionCloseHandles,
  config: BridgeConfig,
  reason: string,
): Promise<void> {
  if (!config.runtimeUrl || !config.runtimeToken) {
    return;
  }
  const now = new Date().toISOString();
  try {
    // Canonical writer: @datacore/worker-runtime owns "append a
    // worker_session event to Runtime" (deployTopology boundary —
    // the bridge must not own Runtime event-API behavior). Stale
    // events do NOT carry closed_at: the Coordinator uses closed_at
    // to distinguish "the worker said it was done" from "the bridge
    // observed it die", and the helper only writes closed_at for
    // state="closed".
    await appendWorkerSessionEvent({
      content: `Worker session ${handles.externalSessionId} marked stale: ${reason}`,
      externalSessionId: handles.externalSessionId,
      forwardedAgentId: handles.source,
      lastUsedAt: now,
      openedAt: handles.openedAt,
      project: handles.project,
      resumed: false,
      resumeSupported: true,
      runtimeToken: config.runtimeToken,
      runtimeUrl: config.runtimeUrl,
      source: handles.source,
      staleReason: reason,
      state: "stale",
      taskId: handles.taskId,
      tool: handles.tool,
    });
  } catch {
    // Best-effort: a Runtime outage during stale write must not
    // crash the bridge. Same risk profile as the existing
    // lookupActiveWorkerSession fetch above.
  }
}

/**
 * Wire a one-shot `exit` listener on the spawned child that writes a
 * stale worker_session event if the child exits too fast on a
 * resumed dispatch.
 *
 * Side-effect free if the dispatch is not resumed, or if the bridge
 * does not have the session handles needed to identify the session
 * (the handles are computed from the dispatch payload and require
 * external_session_id + opened_at + project + task_id + agent_id;
 * see `workerSessionCloseHandlesFromPayload`).
 *
 * The listener is asynchronous w.r.t. the dispatch response: the
 * dispatch endpoint replies 202 immediately after spawn, and the
 * stale-write fires later when (and only if) the child exits early.
 * `child.unref()` does not stop the bridge from observing the exit;
 * unref only removes the child from the parent's "keep me alive"
 * reference set, and the bridge is a long-running daemon either way.
 *
 * The `options` parameter exists for testability: tests inject a
 * fake clock and a stub writer so the listener-firing path can be
 * exercised without subprocesses or HTTP.
 */
export function attachResumeFailureWatchdog(
  child: ExitObservableChild,
  payload: DispatchPayload,
  handles: WorkerSessionCloseHandles | undefined,
  config: BridgeConfig,
  options: {
    readonly earlyExitWindowMs?: number;
    readonly nowMs?: () => number;
    readonly writer?: typeof writeWorkerSessionStale;
  } = {},
): void {
  if (payload.session_dispatch_mode !== "resumed") {
    return;
  }
  if (!handles) {
    return;
  }
  const now = options.nowMs ?? (() => Date.now());
  const writer = options.writer ?? writeWorkerSessionStale;
  const earlyExitWindowMs = options.earlyExitWindowMs ?? 5000;
  const spawnTime = now();
  child.once("exit", (code, signal) => {
    const elapsed = now() - spawnTime;
    if (!shouldMarkSessionStale(payload.session_dispatch_mode, code, signal, elapsed, earlyExitWindowMs)) {
      return;
    }
    const reason = `child exited code=${code} signal=${signal ?? "none"} within ${elapsed}ms of resume`;
    void writer(handles, config, reason);
  });
}

export function workerSessionCloseHandlesFromPayload(
  payload: DispatchPayload,
): WorkerSessionCloseHandles | undefined {
  const externalSessionId = payload.external_session_id?.trim();
  const openedAt = payload.session_opened_at?.trim();
  const project = payload.project?.trim();
  const taskId = payload.task_id?.trim();
  const agentId = payload.agent_id?.trim();
  if (!externalSessionId || !openedAt || !project || !taskId || !agentId) {
    return undefined;
  }
  let tool: string;
  try {
    tool = resolveWorkerIdentity(agentId).tool;
  } catch {
    return undefined;
  }
  return {
    externalSessionId,
    openedAt,
    project,
    source: agentId,
    taskId,
    tool,
  };
}
