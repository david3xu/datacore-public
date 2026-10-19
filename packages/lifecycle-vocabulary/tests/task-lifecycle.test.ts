import { describe, expect, test } from "bun:test";

import {
  ACTIVE_TASK_STATUSES,
  DECISION_STATUS,
  DECISION_STATUSES,
  ENGINEERING_DISCIPLINE_REVIEW_EVIDENCE,
  FRONT_DOOR_OWNED_TASK_PHASES,
  FRONT_DOOR_RESOLVABLE_TASK_LIFECYCLE_BLOCKER_CATEGORIES,
  IMPLEMENTATION_LINK_TASK_PHASES,
  IMPLEMENTATION_READY_TASK_STATUSES,
  IMPLEMENTATION_DEFAULT_REQUIRED_EVIDENCE,
  IMPLEMENTATION_DISCIPLINE_REQUIRED_EVIDENCE,
  REVIEW_VERDICT,
  REVIEW_VERDICTS,
  RUNNABLE_TASK_STATUSES,
  TASK_ACTION,
  TASK_ACTIONS,
  TASK_EVIDENCE_KEY,
  TASK_EVIDENCE_KEYS,
  TASK_LIFECYCLE_BLOCKER_CATEGORIES,
  TASK_LIFECYCLE_BLOCKER_CATEGORY,
  TASK_PHASE,
  TASK_PHASES,
  TASK_STATUS,
  TASK_STATUSES,
  isDecisionStatus,
  isActiveTaskStatus,
  isFrontDoorOwnedTaskPhase,
  isRunnableTaskStatus,
  isReviewVerdict,
  isTaskAction,
  isTaskEvidenceKey,
  isTaskLifecycleBlockerCategory,
  isTaskPhase,
  isTaskStatus,
  isTaskStatusRegression,
  isRunnableTaskStatus,
} from "@datacore/lifecycle-vocabulary";

describe("@datacore/lifecycle-vocabulary task lifecycle", () => {
  test("defines active task-history statuses separately from runnable statuses", () => {
    expect(ACTIVE_TASK_STATUSES).toEqual([
      TASK_STATUS.created,
      TASK_STATUS.assigned,
      TASK_STATUS.inProgress,
      TASK_STATUS.blocked,
      TASK_STATUS.rework,
    ]);
    expect(Object.isFrozen(ACTIVE_TASK_STATUSES)).toBe(true);
    expect(isActiveTaskStatus(TASK_STATUS.created)).toBe(true);
    expect(isActiveTaskStatus(TASK_STATUS.blocked)).toBe(true);
    expect(isRunnableTaskStatus(TASK_STATUS.blocked)).toBe(false);
    expect(isActiveTaskStatus(TASK_STATUS.completed)).toBe(false);
    expect(isActiveTaskStatus(TASK_STATUS.failed)).toBe(false);
    expect(isActiveTaskStatus("unknown_status")).toBe(false);
  });

  test("front-door-owned phases are the operator-side subset of canonical phases", () => {
    for (const phase of FRONT_DOOR_OWNED_TASK_PHASES) {
      expect(TASK_PHASES).toContain(phase);
    }

    expect([...FRONT_DOOR_OWNED_TASK_PHASES]).toEqual([
      "research",
      "design",
      "decision",
      "close",
    ]);
    expect(FRONT_DOOR_OWNED_TASK_PHASES).not.toContain(TASK_PHASE.implementation);
    expect(FRONT_DOOR_OWNED_TASK_PHASES).not.toContain(TASK_PHASE.review);
    expect(FRONT_DOOR_OWNED_TASK_PHASES).not.toContain(TASK_PHASE.rework);
    expect(isFrontDoorOwnedTaskPhase(TASK_PHASE.research)).toBe(true);
    expect(isFrontDoorOwnedTaskPhase(TASK_PHASE.close)).toBe(true);
    expect(isFrontDoorOwnedTaskPhase(TASK_PHASE.implementation)).toBe(false);
    expect(isFrontDoorOwnedTaskPhase(undefined)).toBe(false);
    expect(isFrontDoorOwnedTaskPhase("not-a-phase")).toBe(false);
  });

  test("exports canonical task lifecycle vocabularies", () => {
    expect(TASK_PHASES).toEqual([
      "research",
      "design",
      "decision",
      "implementation",
      "review",
      "rework",
      "close",
    ]);
    expect(TASK_PHASE.review).toBe("review");
    expect(TASK_STATUSES).toEqual([
      "assigned",
      "blocked",
      "completed",
      "created",
      "failed",
      "in_progress",
      "rework",
    ]);
    expect(TASK_STATUS.inProgress).toBe("in_progress");
    expect(RUNNABLE_TASK_STATUSES).toEqual(["created", "assigned", "rework"]);
    expect(IMPLEMENTATION_READY_TASK_STATUSES).toEqual([
      "created",
      "assigned",
      "in_progress",
      "rework",
    ]);
    expect(IMPLEMENTATION_LINK_TASK_PHASES).toEqual(["design", "decision"]);
    expect(TASK_ACTIONS).toEqual(["continue", "delegate", "review", "rework"]);
    expect(TASK_ACTION.delegate).toBe("delegate");
    expect(REVIEW_VERDICTS).toEqual([
      "approved",
      "rework_requested",
      "escalated",
    ]);
    expect(REVIEW_VERDICT.reworkRequested).toBe("rework_requested");
    expect(DECISION_STATUSES).toEqual([
      "open",
      "provisional",
      "effective",
      "superseded",
    ]);
    expect(DECISION_STATUS.effective).toBe("effective");
    expect(TASK_EVIDENCE_KEYS).toEqual([
      "code_change",
      "code_graph_updated",
      "doc_code_bridge_updated",
      "doc_graph_updated",
      "docs_not_needed",
      "docs_updated",
      "architecture_security_review_gate_v1",
      "contract_gate_v1",
      "fallback_behavior_checked",
      "hardcoded_coupling_checked",
      "language_runtime_gate_v1",
      "lesson_ref",
      "research_gate_v1",
      "source_of_truth_checked",
      "test_output",
    ]);
    expect(TASK_EVIDENCE_KEY.sourceOfTruthChecked).toBe("source_of_truth_checked");
    expect(TASK_EVIDENCE_KEY.researchGate).toBe("research_gate_v1");
    expect(TASK_EVIDENCE_KEY.lessonRef).toBe("lesson_ref");
    expect(IMPLEMENTATION_DISCIPLINE_REQUIRED_EVIDENCE).toEqual([
      "code_change",
      "test_output",
      "code_graph_updated",
    ]);
    expect(IMPLEMENTATION_DEFAULT_REQUIRED_EVIDENCE).toEqual([
      "code_change",
      "test_output",
      "code_graph_updated",
      "source_of_truth_checked",
      "hardcoded_coupling_checked",
      "fallback_behavior_checked",
    ]);
    expect(ENGINEERING_DISCIPLINE_REVIEW_EVIDENCE).toEqual([
      "source_of_truth_checked",
      "hardcoded_coupling_checked",
      "fallback_behavior_checked",
    ]);
    expect(TASK_LIFECYCLE_BLOCKER_CATEGORIES).toEqual([
      "active_rework",
      "missing_workspace_intent",
      "missing_decision_readiness",
      "missing_lesson_capture",
      "missing_required_evidence",
      "unsubstantiated_evidence",
      "rework_ignored_verdict",
      "missing_review_verdict",
      "no_eligible_worker",
      "unsafe_workspace_target",
      "task_blocked",
    ]);
    expect(TASK_LIFECYCLE_BLOCKER_CATEGORY.missingRequiredEvidence).toBe(
      "missing_required_evidence",
    );
    expect(FRONT_DOOR_RESOLVABLE_TASK_LIFECYCLE_BLOCKER_CATEGORIES).toEqual([
      "active_rework",
      "missing_workspace_intent",
      "missing_decision_readiness",
      "missing_lesson_capture",
      "missing_required_evidence",
      "missing_review_verdict",
      "unsafe_workspace_target",
      "task_blocked",
    ]);
  });

  test("guards accept only declared task lifecycle values", () => {
    expect(isTaskPhase("implementation")).toBe(true);
    expect(isTaskPhase("problem")).toBe(false);
    expect(isTaskStatus("in_progress")).toBe(true);
    expect(isTaskStatus("paused")).toBe(false);
    expect(isTaskAction("review")).toBe(true);
    expect(isTaskAction("close")).toBe(false);
    expect(isReviewVerdict("approved")).toBe(true);
    expect(isReviewVerdict("rejected")).toBe(false);
    expect(isDecisionStatus("superseded")).toBe(true);
    expect(isDecisionStatus("archived")).toBe(false);
    expect(isTaskEvidenceKey("source_of_truth_checked")).toBe(true);
    expect(isTaskEvidenceKey("lesson_ref")).toBe(true);
    expect(isTaskEvidenceKey("magic_done_flag")).toBe(false);
    expect(isTaskLifecycleBlockerCategory("missing_required_evidence")).toBe(true);
    expect(isTaskLifecycleBlockerCategory("missing_workspace_intent")).toBe(true);
    expect(isTaskLifecycleBlockerCategory("unsafe_workspace_target")).toBe(true);
    expect(isTaskLifecycleBlockerCategory("missing_lesson_capture")).toBe(true);
    expect(isTaskLifecycleBlockerCategory("quota_exceeded")).toBe(false);
  });

  test("runnable status and regression guards use the canonical runnable lane", () => {
    expect(RUNNABLE_TASK_STATUSES.every(isRunnableTaskStatus)).toBe(true);
    expect(isRunnableTaskStatus(TASK_STATUS.inProgress)).toBe(false);
    expect(isTaskStatusRegression(TASK_STATUS.completed, TASK_STATUS.assigned)).toBe(true);
    expect(isTaskStatusRegression(TASK_STATUS.inProgress, TASK_STATUS.rework)).toBe(true);
    expect(isTaskStatusRegression(TASK_STATUS.created, TASK_STATUS.assigned)).toBe(false);
    expect(isTaskStatusRegression(TASK_STATUS.inProgress, TASK_STATUS.completed)).toBe(false);
  });

  test("task lifecycle vocabularies remain immutable", () => {
    for (const values of [
      TASK_PHASES,
      TASK_STATUSES,
      RUNNABLE_TASK_STATUSES,
      IMPLEMENTATION_READY_TASK_STATUSES,
      IMPLEMENTATION_LINK_TASK_PHASES,
      TASK_ACTIONS,
      TASK_EVIDENCE_KEYS,
      IMPLEMENTATION_DISCIPLINE_REQUIRED_EVIDENCE,
      ENGINEERING_DISCIPLINE_REVIEW_EVIDENCE,
      REVIEW_VERDICTS,
      TASK_LIFECYCLE_BLOCKER_CATEGORIES,
      FRONT_DOOR_RESOLVABLE_TASK_LIFECYCLE_BLOCKER_CATEGORIES,
    ]) {
      expect(Object.isFrozen(values)).toBe(true);
    }

    expect(() => {
      (TASK_PHASES as unknown as string[]).push("mutated");
    }).toThrow(TypeError);
    expect(TASK_PHASES).toEqual([
      "research",
      "design",
      "decision",
      "implementation",
      "review",
      "rework",
      "close",
    ]);
  });
});
