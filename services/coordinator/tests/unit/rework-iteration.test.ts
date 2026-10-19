import { describe, expect, test } from "bun:test";

import {
  countReworkRequestedVerdictsForImplementation,
  designEscalationTaskIdFor,
  shouldEscalateReworkToDesign,
} from "../../src/features/dispatch/rework-iteration.ts";
import type { RuntimeEventEnvelope } from "../../src/runtime/client.js";

function verdictEvent(input: {
  readonly eventId: string;
  readonly reviewFor: string;
  readonly verdict: string;
}): RuntimeEventEnvelope {
  return {
    content: `verdict ${input.verdict}`,
    context: {
      review_for: input.reviewFor,
      review_verdict: input.verdict,
      status: "completed",
      summary: "Review task",
      task_id: `review-${input.eventId}`,
    },
    eventId: input.eventId,
    project: "project-a",
    source: "codex-review@gpt-6.1-sol",
    timestamp: "2026-06-13T00:00:00.000Z",
    type: "task_review_verdict",
  };
}

describe("rework-iteration helpers (Gap 5)", () => {
  test("countReworkRequestedVerdictsForImplementation counts only matching rework verdicts", () => {
    const count = countReworkRequestedVerdictsForImplementation({
      implementationTaskId: "impl-1",
      events: [
        verdictEvent({ eventId: "v1", reviewFor: "impl-1", verdict: "rework_requested" }),
        verdictEvent({ eventId: "v2", reviewFor: "impl-1", verdict: "approved" }),
        verdictEvent({ eventId: "v3", reviewFor: "impl-2", verdict: "rework_requested" }),
        verdictEvent({ eventId: "v4", reviewFor: "impl-1", verdict: "rework_requested" }),
      ],
    });
    expect(count).toBe(2);
  });

  test("designEscalationTaskIdFor mirrors lifecycle and sequence suffix conventions", () => {
    expect(designEscalationTaskIdFor("lifecycle-impl-abc", 1)).toBe("lifecycle-design-abc");
    expect(designEscalationTaskIdFor("lifecycle-impl-abc", 2)).toBe("lifecycle-design-abc-2");
    expect(designEscalationTaskIdFor("impl-xyz", 1)).toBe("impl-xyz-design");
    expect(designEscalationTaskIdFor("impl-xyz", 3)).toBe("impl-xyz-design-3");
  });

  test("shouldEscalateReworkToDesign escalates only after the limit is exceeded", () => {
    expect(shouldEscalateReworkToDesign({ limit: 3, reworkCount: 2 })).toBe(false);
    expect(shouldEscalateReworkToDesign({ limit: 3, reworkCount: 3 })).toBe(false);
    expect(shouldEscalateReworkToDesign({ limit: 3, reworkCount: 4 })).toBe(true);
  });
});
