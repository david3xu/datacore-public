import { isWorkerLivenessState } from '@datacore/lifecycle-vocabulary';
import {
  LIVENESS_STATE_HEARTBEAT_INVALID,
  LIVENESS_STATE_HEARTBEAT_LIVE,
  LIVENESS_STATE_HEARTBEAT_STALE,
  LIVENESS_STATE_LAUNCHER_HINT,
  LIVENESS_STATE_NOT_LIVE,
  SECTION_LABEL_WORKERS,
  type BriefingWorker,
  type LivenessState,
  type PresenceEntry,
  type WorkerSection,
} from './contracts';

export function isLiveByHeartbeat(entry: PresenceEntry, nowMs: number): { live: boolean; ageSeconds: number | null } {
  if (!entry.last_heartbeat_at) return { live: false, ageSeconds: null };
  const lastMs = Date.parse(entry.last_heartbeat_at);
  if (!Number.isFinite(lastMs)) return { live: false, ageSeconds: null };
  const ageSeconds = Math.round((nowMs - lastMs) / 1000);
  const stale = entry.stale_after_seconds ?? 0;
  if (ageSeconds < 0 || stale <= 0) return { live: false, ageSeconds };
  return { live: ageSeconds < stale, ageSeconds };
}

export function isValidLivenessState(value: unknown): value is LivenessState {
  return typeof value === "string" && isWorkerLivenessState(value);
}

function emptyLivenessStateCounts(): Record<LivenessState, number> {
  return {
    [LIVENESS_STATE_HEARTBEAT_INVALID]: 0,
    [LIVENESS_STATE_HEARTBEAT_LIVE]: 0,
    [LIVENESS_STATE_HEARTBEAT_STALE]: 0,
    [LIVENESS_STATE_LAUNCHER_HINT]: 0,
    [LIVENESS_STATE_NOT_LIVE]: 0,
  };
}

export function buildWorkerSection(
  briefingWorkers: readonly BriefingWorker[],
  presence: readonly PresenceEntry[],
  nowMs: number,
): WorkerSection {
  const presenceByAgent = new Map<string, PresenceEntry>();
  for (const entry of presence) presenceByAgent.set(entry.agent_id, entry);

  const livenessStateCounts = emptyLivenessStateCounts();
  let hasAuthoritativeLiveness = false;
  let heartbeatLiveCount = 0;
  let briefingLiveCount = 0;

  const rows: WorkerSection["workers"] = briefingWorkers.map((worker) => {
    const livenessState = isValidLivenessState(worker.liveness_state)
      ? worker.liveness_state
      : undefined;
    if (livenessState !== undefined) {
      hasAuthoritativeLiveness = true;
      livenessStateCounts[livenessState] += 1;
    }

    const presenceEntry = presenceByAgent.get(worker.agent_id);
    const { live: heartbeatLive, ageSeconds } = presenceEntry
      ? isLiveByHeartbeat(presenceEntry, nowMs)
      : { live: false, ageSeconds: null };
    if (heartbeatLive) heartbeatLiveCount += 1;
    if (worker.live) briefingLiveCount += 1;

    return {
      agent_id: worker.agent_id,
      cli: worker.cli,
      model_alias: worker.model_alias,
      briefingLive: worker.live,
      heartbeatLive,
      heartbeatAgeSeconds: ageSeconds,
      livenessState,
      livenessReason:
        typeof worker.liveness_reason === "string" && worker.liveness_reason.trim().length > 0
          ? worker.liveness_reason.trim()
          : undefined,
    };
  });

  const notes: string[] = [];
  if (hasAuthoritativeLiveness) {
    const liveByEnum = livenessStateCounts[LIVENESS_STATE_HEARTBEAT_LIVE];
    const launcherHints = livenessStateCounts[LIVENESS_STATE_LAUNCHER_HINT];
    const stale = livenessStateCounts[LIVENESS_STATE_HEARTBEAT_STALE];
    if (briefingWorkers.length > 0 && liveByEnum === 0) {
      notes.push(
        "no worker reports heartbeat_live; auto-workflow dispatch will fail until a launcher heartbeats",
      );
    }
    if (launcherHints > 0) {
      notes.push(
        `${launcherHints} worker(s) in launcher_hint state — launcher started but no heartbeat yet, dispatch may not pick them up`,
      );
    }
    if (stale > 0) {
      notes.push(
        `${stale} worker(s) in heartbeat_stale state — were live, last heartbeat aged out`,
      );
    }
  } else {
    if (briefingLiveCount > 0 && heartbeatLiveCount < briefingLiveCount) {
      notes.push(
        `briefing reports ${briefingLiveCount} live, but only ${heartbeatLiveCount} have a fresh heartbeat — briefing's live flag is launcher-spawn best-effort, not pickup-verified`,
      );
    }
    if (briefingWorkers.length > 0 && heartbeatLiveCount === 0) {
      notes.push(
        "no worker has a recent heartbeat; auto-workflow dispatch will fail until at least one launcher is running",
      );
    }
  }

  return {
    label: SECTION_LABEL_WORKERS,
    registeredCount: briefingWorkers.length,
    briefingLiveCount,
    heartbeatLiveCount,
    hasAuthoritativeLiveness,
    livenessStateCounts,
    workers: rows,
    notes,
  };
}
