// active_rework fired on ANY task whose phase or status is rework, including a
// completed one. That left both reworks of lifecycle-impl-eypctt4r on
// 2026-08-28 permanently blocked: the reason said the work "must be revised
// before the lifecycle can advance" about work already revised, and the only
// recommended action was resolve_blocker, which no MCP tool performs. No
// identity could move them -- the front door had no such tool, and the tasks
// were past the runnable lane so no worker could be dispatched either.

import { describe, expect, test } from "bun:test";

import { buildTaskLifecycleReadiness } from "../../src/features/tasks/readiness.ts";
import type { TaskView } from "../../src/features/tasks/types.ts";

function readiness(task: Partial<TaskView>) {
  return buildTaskLifecycleReadiness({
    findMissingRequiredEvidence: () => [],
    findMissingGraphBackedEvidence: async () => [],
    findMissingEventBackedEvidence: async () => [],
    hasCloseLessonCapture: async () => true,
    hasImplementationReadinessLink: async () => true,
    hasLatestReviewVerdict: false,
    history: [],
    task: { taskId: "t-1", ...task } as TaskView,
    wakeReadiness: { reason: "ready", state: "ready" },
  });
}

const categories = (r: { readonly blockers: readonly { readonly category: string }[] }) =>
  r.blockers.map((b) => b.category);

describe("a finished rework is not an active rework", () => {
  for (const status of ["completed", "failed"]) {
    test(`clears once the rework is ${status}`, async () => {
      const r = await readiness({ phase: "rework", reworkOf: "impl-1", status });
      expect(categories(r)).not.toContain("active_rework");
    });
  }

  for (const status of ["created", "assigned", "in_progress", "rework"]) {
    test(`still blocks while the rework is ${status}`, async () => {
      const r = await readiness({ phase: "rework", reworkOf: "impl-1", status });
      expect(categories(r)).toContain("active_rework");
    });
  }
});
