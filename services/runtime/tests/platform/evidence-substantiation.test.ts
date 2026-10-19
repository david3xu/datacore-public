// Evidence satisfaction was string-set membership: declare `code_change`
// required, write `code_change`, done. Typing the label WAS the evidence.
//
// The fixtures below are the real 2026-08-28 events. lifecycle-impl-p5wf4yg0-rework
// produced no commit and passed with all six category keys. The Codex review that
// caught the defect wrote eleven entries naming actual shas, test counts and
// reproductions. Nothing in the gate could tell them apart.

import { describe, expect, test } from "bun:test";

import { buildTaskLifecycleReadiness } from "../../src/features/tasks/readiness.ts";
import { findMissingRequiredEvidence } from "../../src/features/tasks/normalization.ts";
import type { TaskView } from "../../src/features/tasks/types.ts";
import type { StoredEvent } from "../../src/platform/events/envelope.ts";

const REQUIRED = [
  "code_change",
  "test_output",
  "code_graph_updated",
  "source_of_truth_checked",
  "hardcoded_coupling_checked",
  "fallback_behavior_checked",
];

function history(evidence: readonly string[]): readonly StoredEvent[] {
  return [
    { context: { required_evidence: REQUIRED, task_id: "t-1" }, type: "task_start" },
    { context: { evidence, task_id: "t-1" }, type: "task_complete" },
  ] as unknown as readonly StoredEvent[];
}

// Evidence gates run at completion (implementation+completed, or phase close),
// which is the only point at which "what did you actually do" is answerable.
function readiness(events: readonly StoredEvent[], task: Partial<TaskView> = {}) {
  return buildTaskLifecycleReadiness({
    findMissingRequiredEvidence,
    findMissingGraphBackedEvidence: async () => [],
    findMissingEventBackedEvidence: async () => [],
    hasCloseLessonCapture: async () => true,
    hasImplementationReadinessLink: async () => true,
    hasLatestReviewVerdict: false,
    history: events,
    task: { phase: "implementation", status: "completed", taskId: "t-1", ...task } as TaskView,
    wakeReadiness: { reason: "ready", state: "ready" },
  });
}

const categories = (r: { readonly blockers: readonly { readonly category: string }[] }) =>
  r.blockers.map((b) => b.category);

describe("evidence must state what was done, not which boxes were ticked", () => {
  test("one detailed entry per required key satisfies coverage and substantiation", async () => {
    const entries = REQUIRED.map((key) => `${key}: verified src/example.ts at commit ff68a2ce`);
    const result = categories(await readiness(history(entries)));
    expect(result).not.toContain("missing_required_evidence");
    expect(result).not.toContain("unsubstantiated_evidence");
  });

  test("prefix coverage requires an exact key, colon, and nonempty detail", () => {
    const events = history([]);
    for (const invalid of ["code_change:", "code_change:   ", "code_change_extra: commit ff68a2ce", "code_change commit ff68a2ce"]) {
      expect(findMissingRequiredEvidence(events, { evidence: [invalid] })).toContain("code_change");
    }
    expect(findMissingRequiredEvidence(events, { evidence: ["code_change: commit ff68a2ce"] })).not.toContain("code_change");
    expect(findMissingRequiredEvidence(events, { evidence: ["code_change"] })).not.toContain("code_change");
  });

  test("blocks the six bare category keys — the shape that passed while producing no commit", async () => {
    expect(categories(await readiness(history(REQUIRED)))).toContain("unsubstantiated_evidence");
  });

  test("accepts the reviewer's shape, which names checkable facts", async () => {
    const real = [
      ...REQUIRED,
      "bun test: 12 pass, 0 fail, 38 expect() calls",
      "Remote refs/heads/main: 7e9992bbdde8691c30341bdd76657e3907955d09",
      "wc -l src/*.ts: 98 total source lines",
    ];
    expect(categories(await readiness(history(real)))).not.toContain("unsubstantiated_evidence");
  });

  test("one substantiating entry alongside the keys is enough", async () => {
    const mixed = [...REQUIRED, "commit ff68a2ce"];
    expect(categories(await readiness(history(mixed)))).not.toContain("unsubstantiated_evidence");
  });

  test("does not fire when no evidence is declared required", async () => {
    const none = [
      { context: { required_evidence: [], task_id: "t-1" }, type: "task_start" },
      { context: { evidence: [], task_id: "t-1" }, type: "task_complete" },
    ] as unknown as readonly StoredEvent[];
    expect(categories(await readiness(none))).not.toContain("unsubstantiated_evidence");
  });
});

describe("a rework must reference the verdict that caused it", () => {
  test("blocks a rework whose evidence never mentions its source", async () => {
    const r = await readiness(history([...REQUIRED, "commit ff68a2ce"]), { reworkOf: "lifecycle-impl-p5wf4yg0" });
    expect(categories(r)).toContain("rework_ignored_verdict");
  });

  test("passes once the evidence cites the source task", async () => {
    const cited = [...REQUIRED, "addresses lifecycle-impl-p5wf4yg0 findings 1-5 at ff68a2ce"];
    const r = await readiness(history(cited), { reworkOf: "lifecycle-impl-p5wf4yg0" });
    expect(categories(r)).not.toContain("rework_ignored_verdict");
  });

  test("does not fire on a task that is not a rework", async () => {
    const r = await readiness(history([...REQUIRED, "commit ff68a2ce"]));
    expect(categories(r)).not.toContain("rework_ignored_verdict");
  });
});
