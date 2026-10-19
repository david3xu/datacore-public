// A status-less `task_update` must not overwrite the status a task already has.
//
// This is the bug that stranded a real task. The sequence, in order:
//
//   1. A worker hit missing_decision_readiness and BLOCKED rather than bypassing
//      Runtime -- the behaviour its instructions ask for. The task became
//      `blocked`, which `resume_rework_flow` recognises as an active rework loop
//      and can recover.
//   2. The operator applied the documented remediation: a `task_update` carrying
//      `decision_ref`, which cleared the blocker.
//   3. That update named no status, so the fold applied `task_update`'s default
//      of `in_progress`. Both statuses sit past the runnable lane, so no
//      regression guard fired and nothing was reported.
//   4. `in_progress` is not `blocked`, so the recovery path stopped recognising
//      the task. The Coordinator claims only created/assigned/rework, so nothing
//      could pick it up either. The task was unreachable, permanently.
//
// The fix for the blocker is what destroyed the escape from it, and a worker was
// punished for doing the correct thing. A partial edit -- attaching a
// decision_ref, adding evidence -- asserts nothing about lifecycle position and
// must leave it alone.

import { describe, expect, test } from "bun:test";

import { replayTaskViews } from "../../src/features/tasks/replay.js";

type Event = Parameters<typeof replayTaskViews>[0][number];

let seq = 0;
function event(type: string, context: Record<string, unknown>, content = "c"): Event {
  seq += 1;
  return {
    content,
    context: { task_id: "T-1", ...context },
    eventId: `e${seq}`,
    project: "p",
    source: "claude-worker@sonnet",
    timestamp: `2026-08-29T13:${String(50 + seq).padStart(2, "0")}:00.000Z`,
    type,
  } as unknown as Event;
}

function statusOf(events: readonly Event[]): string | undefined {
  return replayTaskViews(events).find((t) => t.taskId === "T-1")?.status;
}

describe("folding a task_update onto an existing task", () => {
  test("a status-less update leaves a blocked task blocked", () => {
    // The exact sequence that stranded the real task.
    expect(statusOf([
      event("task_start", { status: "created", phase: "implementation" }),
      event("task_block", { status: "blocked" }),
      event("task_update", { decision_ref: "01a04db1-25f9-7704-9301-6cf3def6ab93" }),
    ])).toBe("blocked");
  });

  test("an update that names a status is still honoured", () => {
    // Silence means "no opinion", not "never changes". An explicit status is an
    // assertion and must win.
    expect(statusOf([
      event("task_start", { status: "created" }),
      event("task_block", { status: "blocked" }),
      event("task_update", { status: "in_progress" }),
    ])).toBe("in_progress");
  });

  test("a status-less update on a fresh task still gets the default", () => {
    // With no prior status there is nothing to preserve, so the type's default
    // remains the only sensible answer.
    expect(statusOf([
      event("task_update", { phase: "implementation" }),
    ])).toBe("in_progress");
  });

  test("terminal events keep their meaning without stating it", () => {
    // task_complete means completed whether or not the caller says so; only
    // task_update is treated as a partial edit.
    expect(statusOf([
      event("task_start", { status: "created" }),
      event("task_complete", {}),
    ])).toBe("completed");
    expect(statusOf([
      event("task_start", { status: "created" }),
      event("task_fail", {}),
    ])).toBe("failed");
  });

  test("a status-less update does not resurrect a completed task", () => {
    // The same preservation rule protects the other end of the lifecycle: an
    // evidence attachment after completion must not quietly reopen the task.
    expect(statusOf([
      event("task_start", { status: "created" }),
      event("task_complete", { status: "completed" }),
      event("task_update", { evidence: ["code_change"] }),
    ])).toBe("completed");
  });
});
