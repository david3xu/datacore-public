import type { JsonObject } from "@datacore/runtime-contracts/json";
import { asArray, asObject, asString } from "../shared/mcp.ts";

function fail(message: string): never {
  throw new Error(message);
}

function fieldString(object: JsonObject, field: string): string {
  const value = object[field];
  if (typeof value !== "string" || value.trim().length === 0) {
    fail(`Expected ${field} to be a non-empty string.`);
  }
  return value;
}

function fieldBool(object: JsonObject, field: string): boolean {
  const value = object[field];
  if (typeof value !== "boolean") {
    fail(`Expected ${field} to be a boolean.`);
  }
  return value;
}

export function assertReviewHandoffEvidence(content: JsonObject): void {
  const handoff = asObject(content.review_handoff_evidence, "review_handoff_evidence");
  const coverage = asObject(handoff.evidence_coverage, "review_handoff_evidence.evidence_coverage");
  asArray(coverage.required_evidence, "review_handoff_evidence.evidence_coverage.required_evidence");
  asArray(coverage.satisfied_required_evidence, "review_handoff_evidence.evidence_coverage.satisfied_required_evidence");
  asArray(coverage.missing_required_evidence, "review_handoff_evidence.evidence_coverage.missing_required_evidence");
  fieldBool(handoff, "review_ready");
  fieldString(handoff, "review_ready_reason");
}

export function assertResumeReworkFlow(content: JsonObject): void {
  fieldBool(content, "rework_ready");
  const next = asObject(content.recommended_next_action, "recommended_next_action");
  fieldString(next, "action");
  fieldString(next, "reason");
  const execution = asObject(content.execution_transition, "execution_transition");
  fieldString(execution, "front_door_action");
}

export function assertCloseHandoff(content: JsonObject): void {
  const handoff = asObject(content.close_handoff, "close_handoff");
  fieldBool(handoff, "close_ready");
  fieldString(handoff, "close_ready_reason");
  asArray(handoff.missing_close_requirements, "close_handoff.missing_close_requirements");
  const coverage = asObject(handoff.evidence_coverage, "close_handoff.evidence_coverage");
  asArray(coverage.required_evidence, "close_handoff.evidence_coverage.required_evidence");
  asArray(coverage.satisfied_required_evidence, "close_handoff.evidence_coverage.satisfied_required_evidence");
  asArray(coverage.missing_required_evidence, "close_handoff.evidence_coverage.missing_required_evidence");
}

export function assertProjectWorkflowStory(content: JsonObject): void {
  fieldString(content, "front_door_action");
  const recommendations = asArray(content.recommended_tasks, "recommended_tasks");
  if (recommendations.length === 0) {
    fail("Expected at least one recommended task in project_next_work_set output.");
  }
  const blockedSummary = asObject(content.blocked_summary, "blocked_summary");
  const blockedTotal = blockedSummary.total_blocked_count;
  if (typeof blockedTotal !== "number" || blockedTotal < 0) {
    fail("Expected blocked_summary.total_blocked_count to be a non-negative number.");
  }
}
