import { describe, expect, test } from "bun:test";

import {
  PREFLIGHT_STATUS_BLOCKED,
} from "@datacore/runtime-contracts/executor-capability-projection";
import {
  TASK_LIFECYCLE_BLOCKER_CATEGORY,
} from "@datacore/lifecycle-vocabulary";

import {
  buildImplementationPipelineSection,
  deriveImplementationPipelineStage,
  IMPLEMENTATION_PIPELINE_STAGE,
  isImplementationPipelineTask,
} from "../src/implementation-pipeline";

describe("implementation pipeline projection", () => {
  test("isImplementationPipelineTask matches implementation phase or task_type", () => {
    expect(isImplementationPipelineTask({ phase: "implementation" })).toBe(true);
    expect(isImplementationPipelineTask({ task_type: "implementation" })).toBe(true);
    expect(isImplementationPipelineTask({ phase: "review" })).toBe(false);
  });

  test("deriveImplementationPipelineStage defaults new implementation tasks to created", () => {
    expect(
      deriveImplementationPipelineStage({
        task: {
          phase: "implementation",
          task_type: "implementation",
          status: "assigned",
        },
      }),
    ).toBe(IMPLEMENTATION_PIPELINE_STAGE.created);
  });

  test("deriveImplementationPipelineStage maps leased wake readiness to running", () => {
    expect(
      deriveImplementationPipelineStage({
        task: {
          phase: "implementation",
          status: "assigned",
        },
        teamState: {
          status: "assigned",
          wakeReadinessState: "leased",
          leasePresent: true,
          lifecycleBlockers: [],
          lifecycleReady: false,
          latestReviewVerdict: undefined,
        },
      }),
    ).toBe(IMPLEMENTATION_PIPELINE_STAGE.running);
  });

  test("deriveImplementationPipelineStage maps dispatch_preflight blocked to failed_dispatch", () => {
    expect(
      deriveImplementationPipelineStage({
        dispatchPreflight: { status: PREFLIGHT_STATUS_BLOCKED },
        task: {
          phase: "implementation",
          status: "assigned",
        },
      }),
    ).toBe(IMPLEMENTATION_PIPELINE_STAGE.failedDispatch);
  });

  test("deriveImplementationPipelineStage maps approved linked review verdict", () => {
    expect(
      deriveImplementationPipelineStage({
        linkedReview: {
          status: "completed",
          wakeReadinessState: "ready",
          leasePresent: false,
          lifecycleBlockers: [],
          lifecycleReady: true,
          latestReviewVerdict: "approved",
        },
        task: {
          phase: "implementation",
          status: "completed",
        },
        teamState: {
          status: "completed",
          wakeReadinessState: "ready",
          leasePresent: false,
          lifecycleBlockers: [],
          lifecycleReady: true,
          latestReviewVerdict: undefined,
        },
      }),
    ).toBe(IMPLEMENTATION_PIPELINE_STAGE.approved);
  });

  test("buildImplementationPipelineSection groups tasks into columns", () => {
    const section = buildImplementationPipelineSection({
      tasks: [
        {
          task_id: "impl-created",
          phase: "implementation",
          task_type: "implementation",
          status: "created",
        },
        {
          task_id: "impl-running",
          phase: "implementation",
          task_type: "implementation",
          status: "in_progress",
        },
      ],
      taskRows: [
        {
          task_id: "impl-created",
          phase: "implementation",
          status: "created",
          assigned_to: "cursor",
        },
        {
          task_id: "impl-running",
          phase: "implementation",
          status: "in_progress",
          assigned_to: "cursor",
        },
      ],
      teamStates: [
        {
          task_id: "impl-running",
          status: "in_progress",
          task_type: "implementation",
          wake_readiness: { state: "leased", reason: "leased", blocked_agent_id: null },
          lifecycle_readiness: { ready: false, blockers: [], summary: "not ready" },
          lease: { lease_id: "lease-1" },
        },
      ],
    });

    expect(section.totalCount).toBe(2);
    const created = section.columns.find(
      (column) => column.stage === IMPLEMENTATION_PIPELINE_STAGE.created,
    );
    const running = section.columns.find(
      (column) => column.stage === IMPLEMENTATION_PIPELINE_STAGE.running,
    );
    expect(created?.entries.map((entry) => entry.task_id)).toEqual(["impl-created"]);
    expect(running?.entries.map((entry) => entry.task_id)).toEqual(["impl-running"]);
  });

  test("deriveImplementationPipelineStage maps missing review verdict to review_pending", () => {
    expect(
      deriveImplementationPipelineStage({
        task: {
          phase: "implementation",
          status: "completed",
        },
        teamState: {
          status: "completed",
          wakeReadinessState: "ready",
          leasePresent: false,
          lifecycleBlockers: [
            {
              category: TASK_LIFECYCLE_BLOCKER_CATEGORY.missingReviewVerdict,
              reason: "Awaiting review verdict.",
            },
          ],
          lifecycleReady: false,
          latestReviewVerdict: undefined,
        },
      }),
    ).toBe(IMPLEMENTATION_PIPELINE_STAGE.reviewPending);
  });
});
