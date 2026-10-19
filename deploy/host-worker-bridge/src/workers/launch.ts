import { spawn } from "node:child_process";
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  isWorkspaceIntentRequiredTaskType,
  WORKSPACE_INTENT_KIND,
} from "@datacore/lifecycle-vocabulary";
import {
  WORKER_RUN_METADATA_TYPE,
  WORKER_RUN_METADATA_VERSION,
  type WorkerRunMetadataV1,
} from "@datacore/platform-contracts";
import { createComponentLogger } from "@datacore/workspace-tooling/structured-log";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { defaultConfig } from "../config/bridge";
import {
  buildPrompt,
  collectRecentWorkspaceFiles,
  readPriorAttemptState,
  type PriorAttemptState,
} from "../dispatch/prompt-context";
import { requiredPayloadString } from "../dispatch/payload";
import {
  validateNewRepoWorkspaceIntent,
  workspaceForDispatch,
} from "../dispatch/workspace";
import type { DispatchPayload, SessionScope } from "../dispatch/types";
import {
  agyCommand,
  buildClaudeCodeLifecycleOperatorCommand,
  buildClaudeCodeWorkerCommand,
  buildCodexWorkerCommand,
  codexReasoningEffortForTask,
  reasoningEffortForTaskComplexity,
  buildLegacyDispatchCommand,
  buildWorkerSpawnEnv,
  genericCommand,
} from "./cli-commands";
import { catalogWorkerForAgentId, shellQuote } from "./cli-resolver";
import {
  attachResumeFailureWatchdog,
  workerSessionCloseHandlesFromPayload,
  type ExitObservableChild,
  type WorkerSessionCloseHandles,
} from "./session-lifecycle";
import { attachDispatchFailureWatchdog } from "./dispatch-failure-watchdog";
import {
  generateWorkerSessionId,
  registerWorker,
  unregisterWorker,
  workerRunLogFileName,
  type WorkerRegistryEntry,
} from "./registry";

const bridgeLog = createComponentLogger("host-worker-bridge");
export function resolveSessionScope(agentId: string, requested: SessionScope | undefined): SessionScope {
  if (requested) {
    return requested;
  }
  const worker = catalogWorkerForAgentId(agentId);
  if (worker?.cli === "codex" && worker.phases.includes("implementation")) {
    return "feature";
  }
  // All other families: conservative per-task default.
  return "task";
}

export interface LaunchResult {
  readonly accepted: true;
  readonly agent_id: string;
  readonly launcher: string;
  readonly log_path: string;
  readonly pid: number;
  readonly reasoning_effort?: string;
  readonly workspace: string;
  // P0-2 (product-readiness 2026-06-09): the bridge-generated
  // worker_session_id that was set in the spawned worker's env. The
  // caller (Coordinator) can use this to look the worker up via
  // /workers or to correlate later orchestrator handoff events.
  readonly worker_session_id: string;
}

export interface WorkerLaunchOptions {
  /** Pull-mode failure reporting waits until the poller attempts the dispatch audit. */
  readonly dispatchOutcomeRecorded?: Promise<void>;
}

function writeExecutable(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, "utf8");
  chmodSync(path, 0o700);
}

/**
 * Optional identifiers passed to `wrapWithPresence` that let the
 * cleanup trap emit a `worker_session(state="closed")` event to
 * Runtime when the worker subprocess exits. ALL fields must be set
 * for the close call to fire — when any is absent (new session: bridge
 * never sees the codex thread id), the cleanup trap stays
 * presence-only and the close event remains the worker prompt's
 * responsibility via the session-capture step.
 */
function sessionCloseTrapFragment(
  handles: WorkerSessionCloseHandles | undefined,
  helperPath: string,
): string {
  if (!handles) {
    return "";
  }
  const closeContent = `Worker session ${handles.externalSessionId} closed for task ${handles.taskId}.`;
  return `if [ -n "\${DATACORE_RUNTIME_BEARER_TOKEN:-}" ] && [ -n "\${DATACORE_RUNTIME_URL:-}" ]; then
  __close_ts="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  bun ${shellQuote(helperPath)} \\
    --runtime-url "$DATACORE_RUNTIME_URL" \\
    --runtime-token "$DATACORE_RUNTIME_BEARER_TOKEN" \\
    --project ${shellQuote(handles.project)} \\
    --external-session-id ${shellQuote(handles.externalSessionId)} \\
    --tool ${shellQuote(handles.tool)} \\
    --task-id ${shellQuote(handles.taskId)} \\
    --opened-at ${shellQuote(handles.openedAt)} \\
    --last-used-at "$__close_ts" \\
    --closed-at "$__close_ts" \\
    --forwarded-agent ${shellQuote(handles.source)} \\
    --source ${shellQuote(handles.source)} \\
    --content ${shellQuote(closeContent)} \\
    --state closed \\
    --resume-supported true >/dev/null 2>&1 || true
fi
`;
}

export function wrapWithPresence(command: readonly string[], agentId: string, cli: string, launcher: string, modelAlias: string, config = defaultConfig, workspace = config.cliWorkerRoot, sessionClose?: WorkerSessionCloseHandles): readonly string[] {
  mkdirSync(config.logDir, { recursive: true });
  const wrapperPath = join(config.logDir, `datacore-worker-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.sh`);
  const quotedCommand = command.map(shellQuote).join(" ");
  const heartbeatInterval = Number.isInteger(config.presenceHeartbeatIntervalSeconds) && config.presenceHeartbeatIntervalSeconds > 0
    ? config.presenceHeartbeatIntervalSeconds
    : 10;
  const staleAfter = Number.isInteger(config.presenceStaleAfterSeconds) && config.presenceStaleAfterSeconds > 0
    ? config.presenceStaleAfterSeconds
    : 120;
  const closeFragment = sessionCloseTrapFragment(sessionClose, config.sessionCloseHelper);
  writeExecutable(wrapperPath, `#!/bin/bash
set -euo pipefail
heartbeat_pid=""
bun ${shellQuote(config.presenceUpdater)} ${shellQuote(config.presencePath)} set ${shellQuote(agentId)} ${shellQuote(launcher)} ${shellQuote(cli)} ${shellQuote(modelAlias)} $$ ${shellQuote(String(staleAfter))} >/dev/null 2>&1 || true
heartbeat_loop() {
  while true; do
    sleep ${shellQuote(String(heartbeatInterval))}
    bun ${shellQuote(config.presenceUpdater)} ${shellQuote(config.presencePath)} heartbeat ${shellQuote(agentId)} $$ ${shellQuote(String(staleAfter))} >/dev/null 2>&1 || true
  done
}
heartbeat_loop &
heartbeat_pid="$!"
cleanup() {
  status=$?
  if [ -n "$heartbeat_pid" ]; then kill "$heartbeat_pid" >/dev/null 2>&1 || true; fi
${closeFragment}  bun ${shellQuote(config.presenceUpdater)} ${shellQuote(config.presencePath)} clear ${shellQuote(agentId)} $$ >/dev/null 2>&1 || true
  rm -f ${shellQuote(wrapperPath)}
  exit "$status"
}
trap cleanup EXIT INT TERM HUP
cd ${shellQuote(workspace)}
${quotedCommand}
`);
  return [wrapperPath];
}

export function buildDispatchCommand(payload: DispatchPayload, config = defaultConfig): readonly [command: readonly string[], launcher: string, cli: string, modelAlias: string] {
  const agentId = requiredPayloadString(payload, "agent_id");
  const taskId = requiredPayloadString(payload, "task_id");
  const project = requiredPayloadString(payload, "project");
  const summary = requiredPayloadString(payload, "summary");
  const taskType = payload.task_type?.trim() || "task";
  // Same retry waiver as workspaceForDispatch: attempt 1 creating the repo is
  // what makes attempt 2 violate the empty-target precondition, so re-applying
  // it on a retry fails a task for having made progress.
  const attempt = payload.attempt;
  const isRetry = typeof attempt === "number" && attempt > 1;
  const workspaceIntent = isWorkspaceIntentRequiredTaskType(taskType)
    ? validateNewRepoWorkspaceIntent(payload.workspace_intent, { allowExistingTarget: isRetry })
    : payload.workspace_intent;
  if (workspaceIntent?.kind === WORKSPACE_INTENT_KIND.newRepo) {
    validateNewRepoWorkspaceIntent(workspaceIntent, { allowExistingTarget: isRetry });
  }
  let recentWorkspaceFiles: readonly string[] | undefined;
  if (config.workspaceHintDiffDepth !== undefined) {
    try {
      const workspace = workspaceForDispatch(project, payload, config);
      recentWorkspaceFiles = collectRecentWorkspaceFiles(workspace, config.workspaceHintDiffDepth);
    } catch {
      // Workspace resolution failed; Lever D is a best-effort hint
      // so proceed with no hints rather than blocking the dispatch.
      // The caller resolves the workspace independently for the
      // wrapper script and will surface the same error there if it
      // is fatal.
      recentWorkspaceFiles = undefined;
    }
  }
  // Coordinator forwards the attempt number on the intent. Anything above the
  // first means an earlier worker already ran this task, and the workspace may
  // already hold its finished work.
  let priorAttempt: PriorAttemptState | undefined;
  if (isRetry && typeof attempt === "number") {
    try {
      priorAttempt = readPriorAttemptState(attempt, workspaceForDispatch(project, payload, config));
    } catch (error) {
      // A missing hint must never block a dispatch, but it must not vanish
      // either: swallowing this silently is exactly why the hint appeared in
      // none of four dispatches on 2026-08-28 while its tests passed.
      bridgeLog.warn("prior_attempt_hint_unavailable", {
        attempt,
        detail: errorMessage(error),
        task_id: taskId,
      });
      priorAttempt = undefined;
    }
  }

  const prompt = buildPrompt(
    taskId,
    project,
    agentId,
    summary,
    taskType,
    workspaceIntent,
    payload.task_brief_event_id,
    payload.task_complexity,
    recentWorkspaceFiles,
    priorAttempt,
  );

  const worker = catalogWorkerForAgentId(agentId);
  switch (worker?.cli) {
    case "agy":
      return agyCommand(agentId, prompt, payload.task_complexity);
    case "claude-code":
      return buildClaudeCodeWorkerCommand(agentId, prompt, payload.task_complexity, config);
    case "codex":
      return buildCodexWorkerCommand(agentId, prompt, payload.task_complexity, config);
  }
  if (agentId.includes("lifecycle-operator") || agentId.includes("recovery-operator")) {
    return buildClaudeCodeLifecycleOperatorCommand(agentId, prompt, config);
  }
  if (config.legacyDispatchScript && existsSync(config.legacyDispatchScript)) {
    return buildLegacyDispatchCommand(agentId, prompt, config);
  }
  return genericCommand(agentId, prompt);
}

export function workerRunMetadata(
  payload: DispatchPayload,
  workerSessionId: string,
  startedAt: Date,
): WorkerRunMetadataV1 {
  // agent_id, project and task_id are guarded by requiredPayloadString, but the
  // session id arrives as a bare parameter. An empty one type-checks, is written
  // into the log, and is then rejected by parseWorkerRunMetadata on the way back
  // out -- so the run would be silently dropped from its own evidence bundle as
  // "invalid_metadata" rather than failing here where the cause is visible.
  const sessionId = workerSessionId.trim();
  if (!sessionId) throw new Error("worker_session_id is required");
  const attempt = payload.attempt;
  const executorId = typeof payload.executor_id === "string" && payload.executor_id.trim()
    ? payload.executor_id.trim()
    : undefined;
  const leaseId = typeof payload.lease_id === "string" && payload.lease_id.trim()
    ? payload.lease_id.trim()
    : undefined;
  return {
    agent_id: requiredPayloadString(payload, "agent_id"),
    ...(typeof attempt === "number" && Number.isInteger(attempt) && attempt > 0 ? { attempt } : {}),
    ...(executorId ? { executor_id: executorId } : {}),
    ...(leaseId ? { lease_id: leaseId } : {}),
    project: requiredPayloadString(payload, "project"),
    schema_version: WORKER_RUN_METADATA_VERSION,
    started_at: startedAt.toISOString(),
    task_id: requiredPayloadString(payload, "task_id"),
    type: WORKER_RUN_METADATA_TYPE,
    worker_session_id: sessionId,
  };
}

export function launchWorker(
  payload: DispatchPayload,
  config = defaultConfig,
  // P1-4 (product-readiness 2026-06-09): when redispatchWithHandoff
  // re-spawns a successor, it passes the dying session's id here so
  // the new worker (a) carries DATACORE_PARENT_WORKER_SESSION_ID in
  // its env (for future wrapper-level forwarding) and (b) gets the
  // parentSessionId stored on its registry entry for fast in-memory
  // lineage queries (/metrics). Null/undefined for operator-direct
  // dispatch — these are root-of-chain workers.
  parentSessionId: string | null = null,
  options: WorkerLaunchOptions = {},
): LaunchResult {
  const [command, launcher, cli, modelAlias] = buildDispatchCommand(payload, config);
  const agentId = requiredPayloadString(payload, "agent_id");
  const project = requiredPayloadString(payload, "project");
  const taskId = requiredPayloadString(payload, "task_id");
  const worker = catalogWorkerForAgentId(agentId);
  const reasoningEffort = worker
    ? cli === "codex"
      ? codexReasoningEffortForTask(modelAlias, payload.task_complexity)
      : reasoningEffortForTaskComplexity(payload.task_complexity)
    : undefined;
  const workspace = workspaceForDispatch(project, payload, config);
  const startedAt = new Date();
  const workerSessionId = generateWorkerSessionId(agentId, startedAt);
  const logPath = join(config.logDir, workerRunLogFileName(agentId, workerSessionId, startedAt));
  mkdirSync(config.logDir, { recursive: true });
  const sessionClose = workerSessionCloseHandlesFromPayload(payload);
  const wrapped = wrapWithPresence(command, agentId, cli, launcher, modelAlias, config, workspace, sessionClose);
  writeFileSync(
    logPath,
    `${JSON.stringify(workerRunMetadata(payload, workerSessionId, startedAt))}\n`,
    { encoding: "utf8", flag: "wx", mode: 0o600 },
  );
  const logFd = openSync(logPath, "a");
  // Give the subprocess its session id and preserve the optional handoff parent.
  const spawnEnv = buildWorkerSpawnEnv(process.env, agentId, workerSessionId, parentSessionId);
  // bun-types' ChildProcess omits `once`, which both the registry cleanup below
  // and attachResumeFailureWatchdog rely on. ExitObservableChild already names
  // exactly the surface this code uses, so the widening happens once here rather
  // than as a cast at each call.
  const child = (() => {
    try {
      return spawn(wrapped[0], {
        cwd: workspace,
        detached: true,
        stdio: ["ignore", logFd, logFd],
        env: spawnEnv,
      });
    } catch (error) {
      rmSync(wrapped[0], { force: true });
      throw error;
    } finally {
      closeSync(logFd);
    }
  })() as unknown as ReturnType<typeof spawn> & ExitObservableChild;
  if (typeof child.pid !== "number" || child.pid <= 0) {
    child.once("error", (error) => {
      bridgeLog.warn("worker_spawn_failed", {
        detail: errorMessage(error),
        task_id: taskId,
      });
    });
    rmSync(wrapped[0], { force: true });
    throw new Error(`${cli} did not start a worker process (no PID was assigned).`);
  }
  // P0-2: register the spawned worker so the orchestrator can find
  // it by session id. We register BEFORE attaching the exit listener
  // so the unregister hook doesn't race with the registration.
  // P0-3: store the original payload so redispatchWithHandoff can
  // construct a successor on the same task/agent/workspace.
  // P1-4: store parentSessionId so /metrics + lineage queries can
  // walk the chain in-memory without re-reading the lineage log.
  const entry: WorkerRegistryEntry = {
    workerSessionId,
    pid: child.pid,
    agentId,
    taskId,
    project,
    spawnedAt: new Date(),
    originalPayload: payload,
  };
  if (parentSessionId !== null && parentSessionId.trim().length > 0) {
    (entry as { parentSessionId?: string }).parentSessionId = parentSessionId;
  }
  registerWorker(entry);
  child.once("exit", () => {
    unregisterWorker(workerSessionId);
  });
  // Observe early non-zero exit on resumed dispatches. If codex's
  // resume rejects the thread file (missing or corrupted), the
  // child exits within ~1-2 seconds with non-zero. The watchdog
  // writes a worker_session(state="stale") event so the Coordinator
  // requeues the task immediately rather than waiting for the
  // 120-second presence-stale threshold. No-op for new sessions
  // and for resumed dispatches without complete session handles.
  attachResumeFailureWatchdog(child, payload, sessionClose, config);
  // Fires for every dispatch, not just resumed ones: without a coordination_failed
  // event Coordinator's retry budget never trips and a dead worker's task is
  // re-dispatched forever. See attachDispatchFailureWatchdog.
  attachDispatchFailureWatchdog(child, payload, config, {
    dispatchOutcomeRecorded: options.dispatchOutcomeRecorded,
    logPath,
  });
  child.unref();
  return {
    accepted: true,
    agent_id: agentId,
    launcher,
    log_path: logPath,
    pid: child.pid,
    ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
    workspace,
    worker_session_id: workerSessionId,
  };
}
