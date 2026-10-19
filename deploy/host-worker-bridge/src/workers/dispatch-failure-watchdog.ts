// Record a dispatched worker exit when its task remains runnable.
import { readFileSync } from "node:fs";

import {
  appendCoordinationOutcomeEvent,
  listTaskScopedEvents,
  readWorkerTaskStatus,
} from "@datacore/worker-runtime";
import { collectLogSecretsFromEnv, redactLiteralSecrets } from "@datacore/workspace-tooling/secret-redaction";
import { createComponentLogger } from "@datacore/workspace-tooling/structured-log";
import { sleep } from "@datacore/workspace-tooling/time";
import type { BridgeConfig } from "../config/bridge";
import type { DispatchPayload } from "../dispatch/types";
import type { ExitObservableChild } from "./session-lifecycle";

const bridgeLog = createComponentLogger("host-worker-bridge");

// Coordinator can reclaim tasks in these states after a worker exits.
const RE_DISPATCHABLE_TASK_STATUSES: ReadonlySet<string> = new Set([
  "created",
  "assigned",
  "in_progress",
  "rework",
]);

async function countWorkerEvidence(
  project: string,
  taskId: string,
  config: BridgeConfig,
): Promise<number | undefined> {
  if (!config.runtimeUrl || !config.runtimeToken) return undefined;
  try {
    const events = await listTaskScopedEvents({
      project,
      runtimeToken: config.runtimeToken,
      runtimeUrl: config.runtimeUrl,
      taskId,
      timeoutSeconds: 10,
      types: ["code_node", "code_edge", "task_update"],
    });
    return events.length;
  } catch {
    return undefined;
  }
}

/** Longest worker explanation carried onto a failure event. */
export const WORKER_FINAL_MESSAGE_LIMIT = 1_200;

/** Read the latest structured result or plain-text CLI diagnostic from a run log. */
export function readWorkerFinalMessage(logPath: string): string | undefined {
  let text: string;
  try {
    text = readFileSync(logPath, "utf8");
  } catch {
    return undefined;
  }

  let latest: string | undefined;
  let latestDiagnostic: string | undefined;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("{")) {
      let record: unknown;
      try {
        record = JSON.parse(trimmed);
      } catch {
        continue;
      }

      const candidate = record as { type?: unknown; result?: unknown };
      if (candidate.type === "result" && typeof candidate.result === "string" && candidate.result.trim()) {
        latest = candidate.result.trim();
      }
      continue;
    }

    if (/\b(error|failed|failure|fatal|timed out|timeout)\b/i.test(trimmed)) {
      // AgY's official CLI writes plain text. Keep useful failure context while
      // excluding OAuth URLs and their transient query parameters from Runtime.
      latestDiagnostic = trimmed.replace(/https?:\/\/\S+/gi, "[URL omitted]");
    }
  }

  const message = latest ?? latestDiagnostic;
  if (message === undefined) return undefined;
  const redacted = redactLiteralSecrets(message, collectLogSecretsFromEnv());
  return redacted.length > WORKER_FINAL_MESSAGE_LIMIT
    ? `${redacted.slice(0, WORKER_FINAL_MESSAGE_LIMIT)}…`
    : redacted;
}

/** Record a failed attempt when a worker exits but leaves its task runnable. */
export function attachDispatchFailureWatchdog(
  child: ExitObservableChild,
  payload: DispatchPayload,
  config: BridgeConfig,
  options: {
    readonly readStatus?: typeof readWorkerTaskStatus;
    readonly appendOutcome?: typeof appendCoordinationOutcomeEvent;
    readonly logPath?: string;
    readonly readFinalMessage?: typeof readWorkerFinalMessage;
    readonly settleMs?: number;
    readonly dispatchOutcomeRecorded?: Promise<void>;
  } = {},
): void {
  const project = payload.project?.trim();
  const taskId = payload.task_id?.trim();
  const agentId = payload.agent_id?.trim();
  const runtimeUrl = config.runtimeUrl;
  const runtimeToken = config.runtimeToken;
  if (!project || !taskId || !agentId || !runtimeUrl || !runtimeToken) return;

  // Runtime validates the source against the token identity; without it, skip
  // the write instead of producing an event that Runtime will reject.
  const sourceAgentId = (process.env.DATACORE_WORKER_BRIDGE_AGENT_ID ?? "").trim();
  if (!sourceAgentId) return;

  const readStatus = options.readStatus ?? readWorkerTaskStatus;
  const appendOutcome = options.appendOutcome ?? appendCoordinationOutcomeEvent;
  const settleMs = options.settleMs ?? 3000;

  child.once("exit", (code, signal) => {
    void (async () => {
      await options.dispatchOutcomeRecorded;
      // Let a worker's terminal task event land before reading the status.
      await sleep(settleMs);
      const status = await readStatus(project, taskId, config);
      if (status === undefined || !RE_DISPATCHABLE_TASK_STATUSES.has(status)) return;

      // A positive event count is evidence; zero is ambiguous because the
      // best-effort reader also returns an empty list on transport failure.
      const produced = await countWorkerEvidence(project, taskId, config);
      const producedDetail =
        produced !== undefined && produced > 0
          ? ` Worker produced ${produced} task-scoped evidence event(s) before exiting, so the work may already be done -- inspect the workspace before re-running.`
          : "";
      const finalMessage = options.logPath === undefined
        ? undefined
        : (options.readFinalMessage ?? readWorkerFinalMessage)(options.logPath);
      const finalMessageDetail = finalMessage === undefined
        ? ""
        : ` Worker's final message before exiting: ${finalMessage}`;

      const failureMetadata: Record<string, unknown> = {};
      if (produced !== undefined && produced > 0) failureMetadata.worker_evidence_events = produced;
      if (finalMessage !== undefined) failureMetadata.worker_final_message = finalMessage;

      const detail = `worker exited code=${code ?? "null"} signal=${signal ?? "none"} leaving task in "${status}"${producedDetail}` + finalMessageDetail;
      const { attempt, executor_id: executorId, lease_id: leaseId } = payload;
      if (attempt === undefined || executorId === undefined || leaseId === undefined) {
        bridgeLog.warn("dispatch_failure_record_skipped", {
          reason: "payload is missing attempt/executor_id/lease_id required by the coordination_failed schema",
          task_id: taskId,
        });
        return;
      }

      try {
        await appendOutcome({
          content: `Host worker bridge: ${agentId} exited without completing task ${taskId}. ${detail}`,
          context: {
            attempt,
            executor_id: executorId,
            failure_class: "host_worker_bridge_worker_exited_without_outcome",
            failure_detail: detail,
            ...(Object.keys(failureMetadata).length > 0 ? { metadata: failureMetadata } : {}),
            lease_id: leaseId,
            target_agent: agentId,
            work_id: taskId,
            work_kind: "task",
          },
          project,
          runtimeToken,
          runtimeUrl,
          source: sourceAgentId,
          type: "coordination_failed",
        });
        bridgeLog.warn("dispatch_failure_recorded", {
          agent_id: agentId,
          exit_code: code,
          task_id: taskId,
          task_status: status,
        });
      } catch (error) {
        // This write prevents a worker that exited without an outcome from
        // being silently reclaimed forever.
        bridgeLog.warn("dispatch_failure_record_failed", {
          error: error instanceof Error ? error.message : "unknown outcome write failure",
          task_id: taskId,
        });
      }
    })();
  });
}
