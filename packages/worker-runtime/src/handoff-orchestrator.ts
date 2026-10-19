// T9 auto-handoff orchestrator. Token parsing, configuration, and handoff
// file formats live in focused modules; this module owns threshold state.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { prettyJson } from "@datacore/workspace-tooling/json";
import { createComponentLogger } from "@datacore/workspace-tooling/structured-log";

import { handoffFilePathFor, loadTriggeredFromDisk, persistTriggeredToDisk } from "./handoff-files.ts";
import { shouldTriggerHandoff, tailJsonl } from "./handoff-usage.ts";
import type { HandoffTriggerEvent, OrchestrateHandoffDeps, OrchestratorHandle, OrchestratorMetricsSnapshot, UsageRecordSnapshot } from "./handoff-types.ts";

const log = createComponentLogger("handoff-orchestrator");

interface TrackedSession {
  readonly lastActivity: number;
  readonly tokens: number;
}

/**
 * Write the handoff event to disk (when handoffOutputDir is set)
 * and notify the in-process callback.
 * File-write failure is non-fatal — the in-process callback still
 * fires; the receiver-side dispatch loop will skip the missing
 * file and the orchestrator's persisted triggered set prevents a
 * re-fire on next record.
 */
function writeAndNotifyHandoff(
  event: HandoffTriggerEvent,
  deps: OrchestrateHandoffDeps,
): void {
  const outputDir = deps.config.handoffOutputDir;
  const filePath = handoffFilePathFor(outputDir, event.workerSessionId);
  if (outputDir && filePath) {
    try {
      if (!existsSync(outputDir)) {
        mkdirSync(outputDir, { recursive: true });
      }
      writeFileSync(filePath, prettyJson(event));
    } catch (e) {
      const msg = errorMessage(e);
      log.error("handoff_file_write_failed", { detail: msg });
    }
  }
  deps.onHandoffTriggered(event);
}

/**
 * Writes a new threshold event without generated summary fields.
 * readHandoffFile continues to parse those fields from older files.
 */
function fireHandoffSync(
  baseEvent: Omit<HandoffTriggerEvent, "summary" | "structured_summary">,
  deps: OrchestrateHandoffDeps,
): void {
  // No summary field on the event — receivers default to null via
  // readHandoffFile. This keeps existing JSON files round-trip-stable.
  writeAndNotifyHandoff(baseEvent, deps);
}

/**
 * Runs the orchestrator: tails the JSONL, accumulates tokens per
 * worker_session_id, fires onHandoffTriggered exactly once per
 * session when its cumulative tokens cross the threshold.
 *
 * Returns an OrchestratorHandle the caller uses to stop the
 * orchestrator (e.g. on bridge shutdown) AND to read orchestrator
 * state for the /metrics endpoint (P1-6).
 */
export function orchestrateHandoff(deps: OrchestrateHandoffDeps): OrchestratorHandle {
  const now = deps.now ?? ((): number => Date.now());
  const sessions = new Map<string, TrackedSession>();
  // Triggered set: load from disk if statePath is configured, else
  // start empty. This is the P0-9 piece — restart of the orchestrator
  // process does not re-fire handoffs for sessions whose tokens are
  // still above threshold but already received their handoff.
  const triggered = loadTriggeredFromDisk(deps.config.statePath);
  let lastJsonlReadTs: string | null = null;
  let lastTriggerTs: string | null = null;
  let orchestratorRunning = true;

  const evictIdleSessionsIfNeeded = (): void => {
    const max = deps.config.maxTrackedSessions;
    if (max === null) return;
    while (sessions.size > max) {
      let oldestWsid: string | null = null;
      let oldestTs = Number.POSITIVE_INFINITY;
      for (const [wsid, session] of sessions) {
        if (triggered.has(wsid)) continue;
        const activity = session.lastActivity;
        if (activity < oldestTs) {
          oldestTs = activity;
          oldestWsid = wsid;
        }
      }
      if (oldestWsid === null) break;
      sessions.delete(oldestWsid);
    }
  };

  const onRecord = (rec: UsageRecordSnapshot): void => {
    if (rec.worker_session_id === null) return; // Untracked call.
    if (triggered.has(rec.worker_session_id)) return; // Already fired.
    const prior = sessions.get(rec.worker_session_id)?.tokens ?? 0;
    const callTokens =
      (typeof rec.input_tokens === "number" ? rec.input_tokens : 0) +
      (typeof rec.output_tokens === "number" ? rec.output_tokens : 0);
    const next = prior + callTokens;
    sessions.set(rec.worker_session_id, { lastActivity: now(), tokens: next });
    evictIdleSessionsIfNeeded();
    if (shouldTriggerHandoff(next, deps.config.thresholdTokens)) {
      triggered.add(rec.worker_session_id);
      lastTriggerTs = new Date(now()).toISOString();
      // Persist the updated triggered set so a restart of the
      // orchestrator does not re-fire for this session. No-op when
      // statePath is null.
      persistTriggeredToDisk(deps.config.statePath, triggered);
      const baseEvent: Omit<HandoffTriggerEvent, "summary" | "structured_summary"> = {
        workerSessionId: rec.worker_session_id,
        cumulativeTokens: next,
        thresholdTokens: deps.config.thresholdTokens,
        triggeredAt: now(),
        crossingRecord: rec,
      };
      fireHandoffSync(baseEvent, deps);
    }
  };
  const tailHandle = tailJsonl(deps.config.jsonlPath, deps.config.pollIntervalMs, onRecord, {
    sleep: deps.sleep,
    readFile: deps.readFile,
    statSize: deps.statSize,
    onPoll: (isoTimestamp) => {
      lastJsonlReadTs = isoTimestamp;
    },
  });
  const metricsSnapshot = (): OrchestratorMetricsSnapshot => ({
    running: orchestratorRunning,
    lastJsonlReadTs,
    lastTriggerTs,
    thresholdTokens: deps.config.thresholdTokens,
    sessionsTracked: sessions.size,
    handoffsTriggered: triggered.size,
    sessionTokens: new Map(
      [...sessions].map(([workerSessionId, session]) => [workerSessionId, session.tokens] as const),
    ),
    triggeredSessionIds: new Set(triggered),
  });
  const stop = (): void => {
    orchestratorRunning = false;
    tailHandle.stop();
  };
  return { stop, done: tailHandle.done, metricsSnapshot };
}
