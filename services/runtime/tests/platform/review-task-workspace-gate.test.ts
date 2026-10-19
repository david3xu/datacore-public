// A review task inherits task_type from the task it reviews. A review of
// new-repository work therefore arrives as workspace.new_repo with
// workspace_intent null, and the repo-creation gate held it to a requirement
// reviewing can never satisfy: nothing a reviewer does creates a repository, so
// nothing ever populates that intent.
//
// The live effect was a review task simultaneously reporting ready:false with a
// missing_workspace_intent blocker AND status completed with an approved
// verdict. An operator reading the blocker reported a healthy review as
// stalled, twice.

import { describe, expect, test } from "bun:test";

import { buildTaskLifecycleReadiness } from "../../src/features/tasks/readiness.ts";
import type { TaskView } from "../../src/features/tasks/types.ts";

function readinessFor(task: Partial<TaskView>) {
  return buildTaskLifecycleReadiness({
    findMissingRequiredEvidence: () => [],
    findMissingGraphBackedEvidence: async () => [],
    findMissingEventBackedEvidence: async () => [],
    hasCloseLessonCapture: async () => true,
    hasImplementationReadinessLink: async () => true,
    hasLatestReviewVerdict: false,
    history: [],
    task: { status: "created", taskId: "t-1", ...task } as TaskView,
    wakeReadiness: { reason: "ready", state: "ready" },
  });
}

function workspaceBlockers(readiness: { readonly blockers: readonly { readonly category: string }[] }) {
  return readiness.blockers.filter((blocker) => blocker.category === "missing_workspace_intent");
}

describe("repo-creation gate applies to work that creates a repo, not to its review", () => {
  test("does not block a review task that inherited workspace.new_repo", async () => {
    const readiness = await readinessFor({
      phase: "review",
      reviewFor: "lifecycle-impl-22n1wz2v",
      taskType: "workspace.new_repo",
    });
    expect(workspaceBlockers(readiness)).toEqual([]);
  });

  test("still blocks the implementation task that actually creates the repo", async () => {
    const readiness = await readinessFor({
      phase: "implementation",
      taskType: "workspace.new_repo",
    });
    expect(workspaceBlockers(readiness)).toHaveLength(1);
    expect(workspaceBlockers(readiness)[0]?.category).toBe("missing_workspace_intent");
  });

  test("exempts a review task identified by reviewFor even without the review phase", async () => {
    // Belt and braces: reviewFor is the durable marker, phase can be omitted.
    const readiness = await readinessFor({
      reviewFor: "lifecycle-impl-22n1wz2v",
      taskType: "workspace.new_repo",
    });
    expect(workspaceBlockers(readiness)).toEqual([]);
  });
});
