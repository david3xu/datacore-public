import { createComponentLogger } from "@datacore/workspace-tooling/structured-log";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { defaultConfig } from "../config/bridge";
import type { DispatchPayload } from "../dispatch/types";
import {
  handoffFilePathFor,
  loadHandoffConfig,
  orchestrateHandoff,
  type OrchestratorHandle,
} from "@datacore/worker-runtime/handoff-orchestrator";
import { appendLineageRecord } from "../handoff-lineage";
import { launchWorker, type LaunchResult } from "./launch";
import { getWorker, signalWorkerForHandoff } from "./registry";

const orchestratorLog = createComponentLogger("auto-handoff-orchestrator");

/**
 * P0-3 (product-readiness 2026-06-09): re-dispatch a successor
 * worker on the same task, with DATACORE_HANDOFF_SOURCE pointing at
 * the handoff file the orchestrator wrote. Returns the LaunchResult
 * of the successor when re-dispatch succeeded, or null when:
 *   - the original worker is not in the registry (already pruned)
 *   - the registry entry has no originalPayload (e.g. test-only
 *     registration without a real dispatch)
 *
 * The handoff content is conveyed via env var, not a payload field,
 * to keep this commit minimal — wrappers that want to inspect the
 * handoff can read DATACORE_HANDOFF_SOURCE on startup. Future work
 * can promote this into a first-class DispatchPayload field.
 *
 * Exported for unit tests.
 */
export function redispatchWithHandoff(
  workerSessionId: string,
  handoffPath: string,
  config = defaultConfig,
  // Optional crossing context lets operators trace each lineage link to its
  // triggering orchestration event.
  crossingContext: { crossingRequestId: string | null; lineageLogPath: string | null } = {
    crossingRequestId: null,
    lineageLogPath: null,
  },
): LaunchResult | null {
  const original = getWorker(workerSessionId);
  if (!original?.originalPayload) {
    return null;
  }
  // Save + restore the env var so the successor gets it but other
  // unrelated spawns this process makes don't.
  const prior = process.env.DATACORE_HANDOFF_SOURCE;
  process.env.DATACORE_HANDOFF_SOURCE = handoffPath;
  try {
    // P1-4: pass the dying sid as parent. launchWorker stores it on
    // the new registry entry AND sets DATACORE_PARENT_WORKER_SESSION_ID
    // on the spawn env.
    const result = launchWorker(original.originalPayload, config, workerSessionId);
    // P1-4: write the durable lineage row. We do this AFTER the
    // successor spawn so we don't claim a chain link that didn't
    // happen. The lineage log writer is no-op when path is null,
    // so the existing call sites that don't pass a path continue to
    // work unchanged.
    if (crossingContext.lineageLogPath !== null) {
      appendLineageRecord(crossingContext.lineageLogPath, {
        ts: new Date().toISOString(),
        child_session_id: result.worker_session_id,
        parent_session_id: workerSessionId,
        crossing_request_id: crossingContext.crossingRequestId,
        task_id: original.taskId,
        agent_id: original.agentId,
      });
    }
    return result;
  } finally {
    if (prior === undefined) {
      delete process.env.DATACORE_HANDOFF_SOURCE;
    } else {
      process.env.DATACORE_HANDOFF_SOURCE = prior;
    }
  }
}

/**
 * P0-1 (product-readiness 2026-06-09): boots the auto-handoff
 * orchestrator inside the bridge process when env-configured.
 * Returns the OrchestratorHandle the bridge stops on shutdown AND
 * reads from for /metrics (P1-6), or null when the orchestrator is
 * not configured.
 *
 * Opt-in semantics: the orchestrator's required envs throw on missing
 * via loadHandoffConfig. To distinguish "intentionally off" from
 * "operator forgot a required env," this helper treats absence of
 * DATACORE_AUTO_HANDOFF_JSONL_PATH as the off signal — when that's
 * unset, the orchestrator is silently skipped. When it IS set, the
 * full env contract is enforced and any missing required env
 * propagates as a startup-time error (fail-loud, the operator picked
 * the wrong knob).
 *
 * Exported for tests.
 */
export function startOrchestrator(env: NodeJS.ProcessEnv = process.env): OrchestratorHandle | null {
  // The off-signal: DATACORE_AUTO_HANDOFF_JSONL_PATH unset means the
  // operator hasn't opted into the orchestrator. Existing installs
  // continue to start the bridge without it.
  const jsonlPath = (env.DATACORE_AUTO_HANDOFF_JSONL_PATH ?? "").trim();
  if (jsonlPath.length === 0) {
    return null;
  }
  const handoffConfig = loadHandoffConfig(env);
  // P1-4 (product-readiness 2026-06-09): durable lineage log path.
  // Independent opt-in from the rest of the orchestrator config —
  // when unset the chain still works in-memory via the registry's
  // parentSessionId field, but cross-restart queryability is lost.
  // No default per the project's "fail loud / explicit env" rule:
  // operators who turn the orchestrator on AND want chain history
  // set this env explicitly; operators who want orchestrator-only
  // (no chain log) leave it empty.
  const lineageLogPath = (env.DATACORE_LINEAGE_LOG_PATH ?? "").trim() || null;
  const handle = orchestrateHandoff({
    config: handoffConfig,
    onHandoffTriggered: (event) => {
      // P0-2: dispatch SIGTERM to the matched worker if we know its
      // PID. The wrapWithPresence bash trap handles graceful cleanup
      // (heartbeat-kill, session-close event, presence-clear). The
      // worker's exit removes the entry from the registry via the
      // child.once("exit") hook in launchWorker.
      // P0-3: snapshot the registry entry BEFORE SIGTERM so we
      // still have the originalPayload after signalWorkerForHandoff
      // potentially prunes it (stale-PID case).
      const snapshot = getWorker(event.workerSessionId);
      const dispatched = signalWorkerForHandoff(event.workerSessionId);
      if (dispatched) {
        orchestratorLog.info("handoff_triggered_sigterm_sent", {
          worker_session_id: event.workerSessionId,
          cumulative_tokens: event.cumulativeTokens,
          threshold_tokens: event.thresholdTokens,
          crossing_request_id: event.crossingRecord.request_id,
          pid: snapshot?.pid ?? "unknown",
          task_id: snapshot?.taskId ?? "unknown",
          agent_id: snapshot?.agentId ?? "unknown",
        });
        // P0-3: when the orchestrator wrote a handoff file AND we
        // have the original payload, re-dispatch a successor worker
        // on the same task with DATACORE_HANDOFF_SOURCE pointing at
        // the file. The successor reads it on startup (wrappers can
        // surface it in the prompt or skip it entirely; that's the
        // wrapper's call). The re-dispatch is fire-and-forget — the
        // bridge does not await child exit before respawning, so
        // there's a brief window where both old and new are alive.
        // wrapWithPresence's cleanup is fast (sub-second) and the
        // agentic CLIs each manage their own state files; in
        // practice the old child has finished cleanup before the
        // new one starts using shared resources.
        // handoffFilePathFor already returns null when the output dir is unset,
        // so resolving first and testing the path covers both conditions and
        // leaves handoffPath non-null inside the branch. It also closes a real
        // gap: a set output dir with an empty session id resolved to null and
        // was previously passed straight into redispatch.
        const handoffPath = handoffFilePathFor(
          handoffConfig.handoffOutputDir,
          event.workerSessionId,
        );
        if (handoffPath !== null && snapshot?.originalPayload !== undefined) {
          try {
            // P1-4: thread the crossing context — the JSONL row
            // request_id that caused the orchestrator to fire AND
            // the durable lineage log path — into redispatch so the
            // chain link is recorded on disk.
            const successor = redispatchWithHandoff(
              event.workerSessionId,
              handoffPath,
              defaultConfig,
              {
                crossingRequestId: event.crossingRecord.request_id ?? null,
                lineageLogPath,
              },
            );
            if (successor !== null) {
              orchestratorLog.info("successor_dispatched", {
                task_id: snapshot.taskId,
                agent_id: snapshot.agentId,
                worker_session_id: successor.worker_session_id,
                pid: successor.pid,
                handoff_source: handoffPath,
              });
            } else {
              orchestratorLog.warn("successor_dispatch_null", {
                worker_session_id: event.workerSessionId,
                detail: "registry entry pruned between snapshot and redispatch",
              });
            }
          } catch (e) {
            const msg = errorMessage(e);
            orchestratorLog.error("successor_dispatch_failed", {
              worker_session_id: event.workerSessionId,
              detail: msg,
            });
          }
        } else if (handoffConfig.handoffOutputDir === null) {
          orchestratorLog.info("handoff_output_dir_unset", {
            worker_session_id: event.workerSessionId,
            detail: "no handoff file to point at; successor not auto-dispatched",
          });
        }
      } else {
        // Another bridge may own the worker, or it may have exited before the
        // threshold. Only the owning bridge can signal its process.
        orchestratorLog.warn("handoff_triggered_worker_untracked", {
          worker_session_id: event.workerSessionId,
          cumulative_tokens: event.cumulativeTokens,
          threshold_tokens: event.thresholdTokens,
          crossing_request_id: event.crossingRecord.request_id,
          detail:
            "worker not tracked by this bridge (external dispatch or worker already exited); no SIGTERM dispatched",
        });
      }
    },
  });
  orchestratorLog.info("orchestrator_watching", {
    jsonl_path: handoffConfig.jsonlPath,
    threshold_tokens: handoffConfig.thresholdTokens,
    poll_interval_ms: handoffConfig.pollIntervalMs,
    handoff_dir: handoffConfig.handoffOutputDir ?? null,
    state_path: handoffConfig.statePath ?? null,
  });
  return handle;
}
