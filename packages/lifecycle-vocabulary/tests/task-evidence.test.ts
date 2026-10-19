import { describe, expect, test } from "bun:test";

import {
  findMissingTaskLinkedEvidence,
  GRAPH_BACKED_TASK_EVIDENCE_TYPES,
  isGraphBackedTaskEvidenceKey,
} from "../src/task-evidence.ts";

describe("task-linked evidence", () => {
  test("keyed evidence details still require the matching graph artifact", () => {
    const events = [{
      context: { required_evidence: ["code_graph_updated"] },
      type: "task_start",
    }];
    const additionalContext = {
      evidence: ["code_graph_updated: recorded the changed function"],
    };

    expect(findMissingTaskLinkedEvidence({
      additionalContext,
      events,
      evidenceTypes: GRAPH_BACKED_TASK_EVIDENCE_TYPES,
      hasMatchingEvent: () => false,
      isEvidenceKey: isGraphBackedTaskEvidenceKey,
    })).toEqual(["code_graph_updated"]);
    expect(findMissingTaskLinkedEvidence({
      additionalContext,
      events,
      evidenceTypes: GRAPH_BACKED_TASK_EVIDENCE_TYPES,
      hasMatchingEvent: () => true,
      isEvidenceKey: isGraphBackedTaskEvidenceKey,
    })).toEqual([]);
  });
});
