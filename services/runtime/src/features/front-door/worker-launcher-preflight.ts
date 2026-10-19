import type { WorkerView } from "../workers/service.js";
import { projectGateIncludes } from "../../platform/config/project-gates.js";

const WORKER_LAUNCHER_PREFLIGHT_STATUS_OK = "ok";
const WORKER_LAUNCHER_PREFLIGHT_STATUS_BLOCKED = "blocked";
export const WORKER_LAUNCHER_REMEDIATION_KIND = "launcher_presence_unavailable";
const WORKER_LAUNCHER_BLOCKED_REASON =
  "No live launcher presence is currently recorded for any eligible worker.";
const WORKER_LAUNCHER_ACTION_REQUIRED =
  "Start a host worker bridge or launcher session for an eligible worker, then retry wake_worker after worker liveness reports live.";

export interface WorkerLauncherPreflightResult {
  readonly status:
    | typeof WORKER_LAUNCHER_PREFLIGHT_STATUS_OK
    | typeof WORKER_LAUNCHER_PREFLIGHT_STATUS_BLOCKED;
  readonly checked_at: string;
  readonly live_worker_count: number;
  readonly eligible_worker_count: number;
  readonly reason?: string;
  readonly remediation?: string;
  readonly remediation_details?: WorkerLauncherRemediation;
}

interface WorkerLauncherRemediation {
  readonly remediation_kind: typeof WORKER_LAUNCHER_REMEDIATION_KIND;
  readonly action_required: typeof WORKER_LAUNCHER_ACTION_REQUIRED;
  readonly allowed_shape: Record<string, unknown>;
  readonly example: Record<string, unknown>;
}

export function isWorkerLauncherPreflightGated(
  project: string,
  gateProjects: readonly string[],
): boolean {
  return projectGateIncludes(gateProjects, project);
}

export function evaluateWorkerLauncherPreflight(
  workers: readonly WorkerView[],
  now: () => Date = () => new Date(),
): WorkerLauncherPreflightResult {
  const checkedAt = formatWorkerLauncherPreflightTimestamp(now());
  const liveWorkerCount = workers.filter((worker) => worker.live).length;

  if (liveWorkerCount > 0) {
    return {
      checked_at: checkedAt,
      eligible_worker_count: workers.length,
      live_worker_count: liveWorkerCount,
      status: WORKER_LAUNCHER_PREFLIGHT_STATUS_OK,
    };
  }

  return {
    checked_at: checkedAt,
    eligible_worker_count: workers.length,
    live_worker_count: 0,
    reason: WORKER_LAUNCHER_BLOCKED_REASON,
    remediation: WORKER_LAUNCHER_ACTION_REQUIRED,
    remediation_details: launcherPresenceRemediation(),
    status: WORKER_LAUNCHER_PREFLIGHT_STATUS_BLOCKED,
  };
}

function launcherPresenceRemediation(): WorkerLauncherRemediation {
  return {
    action_required: WORKER_LAUNCHER_ACTION_REQUIRED,
    allowed_shape: {
      host_worker_bridge: {
        command: "bash scripts/start-host-worker-bridge.sh",
        env: {
          DATACORE_RUNTIME_BEARER_TOKEN: "Runtime bearer token for task updates",
          DATACORE_RUNTIME_URL: "Runtime HTTP base URL",
          DATACORE_WORKER_BRIDGE_TOKEN: "host bridge bearer token",
        },
      },
      coordinator_executor_profile: {
        dispatch_wrapper: "deploy/workers/ai-team/dispatch-via-host-bridge.sh",
        requires: [
          "DATACORE_WORKER_BRIDGE_URL",
          "DATACORE_WORKER_BRIDGE_TOKEN",
          "DATACORE_TARGET_AGENT",
          "DATACORE_TASK_ID",
          "DATACORE_TASK_SUMMARY",
          "DATACORE_TASK_PROJECT",
          "DATACORE_RUNTIME_BEARER_TOKEN",
        ],
      },
      retry: {
        condition: "at least one eligible worker reports live launcher presence",
        tool: "wake_worker",
      },
    },
    example: {
      command: "bash scripts/start-host-worker-bridge.sh",
      verify_with: "wake_worker.worker_launcher_preflight.status",
    },
    remediation_kind: WORKER_LAUNCHER_REMEDIATION_KIND,
  };
}

function formatWorkerLauncherPreflightTimestamp(date: Date): string {
  return date.toISOString().replace(".000Z", "Z");
}
