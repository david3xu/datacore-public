import { describe, expect, test } from "bun:test";

import { FrontDoorActionsService } from "../../src/features/front-door/actions.ts";
import {
  WORKER_LAUNCHER_REMEDIATION_KIND,
  evaluateWorkerLauncherPreflight,
  isWorkerLauncherPreflightGated,
} from "../../src/features/front-door/worker-launcher-preflight.ts";
import { WORKER_LAUNCHER_PREFLIGHT_CANARY_PROJECT } from "../../src/platform/config/index.ts";
import type { WorkerView } from "../../src/features/workers/service.ts";
import type { TaskTeamState } from "../../src/features/tasks/types.ts";

const noLauncherWorker: WorkerView = {
  agentId: "codex-worker@gpt-6-luna",
  live: false,
  livenessReason: "No launcher presence is currently recorded for this worker.",
  livenessState: "not_live",
  phases: ["implementation"],
  registered: true,
};

const liveWorker: WorkerView = {
  agentId: "codex-review@gpt-6.1-sol",
  launcher: "host-worker-bridge",
  live: true,
  livenessReason: "Launcher presence is active, but no heartbeat has been reported by this presence contract.",
  livenessState: "launcher_hint",
  phases: ["implementation"],
  registered: true,
};

function fixedClock(): Date {
  return new Date("2026-05-11T10:00:00.000Z");
}

function taskTeamState(
  project: string,
  eligibleWorkers: readonly WorkerView[],
): TaskTeamState {
  return {
    currentAssignedTo: "codex-worker@gpt-6-luna",
    eligibleWorkers,
    lifecycleReadiness: {
      blockers: [],
      ready: true,
      summary: "Task is lifecycle-ready.",
    },
    phase: "implementation",
    project,
    status: "in_progress",
    summary: "Implement worker launcher preflight",
    taskId: "worker-launcher-task",
    taskType: "implementation",
    wakeReadiness: {
      reason: "1 eligible worker matches the current lifecycle state.",
      state: "ready",
    },
    workerPresenceSource: { status: "loaded" },
  };
}

function actionsService(project: string, eligibleWorkers: readonly WorkerView[]): FrontDoorActionsService {
  return new FrontDoorActionsService(
    {
      async requestTaskAction() {
        return {
          acceptedAction: "continue",
          currentAssignedTo: "codex-worker@gpt-6-luna",
          currentStatus: "in_progress",
          event: {
            content: "Requested lifecycle action: continue",
            eventId: "event-1",
            project,
            source: "operator",
            timestamp: "2026-05-11T10:00:00.000Z",
            type: "task_action_request",
          },
          taskId: "worker-launcher-task",
        };
      },
      async getTaskTeamState() {
        return taskTeamState(project, eligibleWorkers);
      },
    } as any,
    {} as any,
    {
      projectionReaderConfig: { maxAgeSeconds: 60, path: undefined },
      workerLauncherPreflightGateProjects: [WORKER_LAUNCHER_PREFLIGHT_CANARY_PROJECT],
    },
  );
}

describe("evaluateWorkerLauncherPreflight", () => {
  test("blocks with structured remediation when no eligible worker has live launcher presence", () => {
    const result = evaluateWorkerLauncherPreflight([noLauncherWorker], fixedClock);

    expect(result).toEqual({
      checked_at: "2026-05-11T10:00:00Z",
      eligible_worker_count: 1,
      live_worker_count: 0,
      reason: "No live launcher presence is currently recorded for any eligible worker.",
      remediation:
        "Start a host worker bridge or launcher session for an eligible worker, then retry wake_worker after worker liveness reports live.",
      remediation_details: {
        action_required:
          "Start a host worker bridge or launcher session for an eligible worker, then retry wake_worker after worker liveness reports live.",
        allowed_shape: {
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
          host_worker_bridge: {
            command: "bash scripts/start-host-worker-bridge.sh",
            env: {
              DATACORE_RUNTIME_BEARER_TOKEN: "Runtime bearer token for task updates",
              DATACORE_RUNTIME_URL: "Runtime HTTP base URL",
              DATACORE_WORKER_BRIDGE_TOKEN: "host bridge bearer token",
            },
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
      },
      status: "blocked",
    });
  });

  test("returns ok when an eligible worker has live launcher presence", () => {
    const result = evaluateWorkerLauncherPreflight([noLauncherWorker, liveWorker], fixedClock);

    expect(result).toEqual({
      checked_at: "2026-05-11T10:00:00Z",
      eligible_worker_count: 2,
      live_worker_count: 1,
      status: "ok",
    });
  });
});

describe("FrontDoorActionsService worker launcher preflight", () => {
  test("treats wildcard gate as enabled for every project", () => {
    expect(isWorkerLauncherPreflightGated("any-project", ["*"])).toBe(true);
    expect(isWorkerLauncherPreflightGated("any-project", [WORKER_LAUNCHER_PREFLIGHT_CANARY_PROJECT]))
      .toBe(false);
  });

  test("adds launcher remediation to wake_worker for gated canary projects", async () => {
    const result = await actionsService(WORKER_LAUNCHER_PREFLIGHT_CANARY_PROJECT, [
      noLauncherWorker,
    ]).wakeWorker({
      source: "operator",
      taskId: "worker-launcher-task",
    });

    expect(result.worker_launcher_preflight).toEqual(
      expect.objectContaining({
        remediation_details: expect.objectContaining({
          remediation_kind: WORKER_LAUNCHER_REMEDIATION_KIND,
        }),
        status: "blocked",
      }),
    );
  });

  test("preserves non-canary wake_worker response shape", async () => {
    const result = await actionsService("non-canary-project", [noLauncherWorker]).wakeWorker({
      source: "operator",
      taskId: "worker-launcher-task",
    });

    expect(result).not.toHaveProperty("worker_launcher_preflight");
  });
});
