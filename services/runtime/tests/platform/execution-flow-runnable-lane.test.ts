// prepare_execution_transition is documented to act "only when Runtime says the
// next valid step is wake_worker". On 2026-08-28 it was called on a COMPLETED
// task and returned top-level blocked:false, shape_ready:true, ready:true and
// workflow_failure_summary:null -- then issued the wake and wrote an event.
//
// The truth was nested two levels down, inside the wake result:
// task_past_runnable_lane, "the Coordinator poller claims only created,
// assigned, and rework, so this wake was recorded but nothing can act on it".
//
// That diagnostic was added earlier the same day and it explained the problem
// without preventing it. A caller reading top-level fields saw success, and a
// junk task_action_request landed in an append-only record. Refusal has to come
// before the action, not as an annotation after it.

import { describe, expect, test } from "bun:test";

import { FrontDoorExecutionFlowService } from "../../src/features/front-door/execution-flow.ts";

function serviceFor(status: string, opts: { readonly onContinue?: () => void } = {}) {
  return new FrontDoorExecutionFlowService(
    { async getTask() { return { project: "p", status, taskId: "t-1" }; } } as never,
    {
      async shapeTaskForExecution() {
        // Deliberately the shape that misled: ready, and recommending a wake.
        return {
          recommended_next_action: { action: "wake_worker" },
          shape_ready: true,
          workflow_failure_summary: null,
        };
      },
    } as never,
    {
      async continueTask() {
        opts.onContinue?.();
        return { ok: true };
      },
    } as never,
  );
}

describe("prepare_execution_transition refuses a task no worker can claim", () => {
  for (const status of ["completed", "failed", "blocked", "in_progress"]) {
    test(`refuses and takes no action when the task is ${status}`, async () => {
      let acted = false;
      const service = serviceFor(status, { onContinue: () => { acted = true; } });
      const result = await service.prepareExecutionTransition({ source: "claude-desktop", taskId: "t-1" });

      expect(result.blocked).toBe(true);
      // The refusal must be readable at the TOP level, not nested in a wake result.
      const failure = result.workflow_failure_summary as Record<string, unknown>;
      expect(failure?.code).toBe("task_past_runnable_lane");
      expect(String(failure?.next_step)).toContain("rework_of");
      // And crucially: nothing was written.
      expect(acted).toBe(false);
    });
  }

  test("still acts on a runnable task", async () => {
    let acted = false;
    const service = serviceFor("created", { onContinue: () => { acted = true; } });
    const result = await service.prepareExecutionTransition({ source: "claude-desktop", taskId: "t-1" });
    expect(acted).toBe(true);
    expect(result.blocked).not.toBe(true);
  });
});
