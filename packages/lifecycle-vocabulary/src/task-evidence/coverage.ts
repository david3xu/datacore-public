// Define task-evidence keys, defaults, and string-level coverage rules.
import { isOneOf } from "../string-membership.ts";

export const TASK_EVIDENCE_KEY = {
  codeChange: "code_change",
  codeGraphUpdated: "code_graph_updated",
  docCodeBridgeUpdated: "doc_code_bridge_updated",
  docGraphUpdated: "doc_graph_updated",
  docsNotNeeded: "docs_not_needed",
  docsUpdated: "docs_updated",
  architectureSecurityReviewGate: "architecture_security_review_gate_v1",
  contractGate: "contract_gate_v1",
  fallbackBehaviorChecked: "fallback_behavior_checked",
  hardcodedCouplingChecked: "hardcoded_coupling_checked",
  languageRuntimeGate: "language_runtime_gate_v1",
  lessonRef: "lesson_ref",
  researchGate: "research_gate_v1",
  sourceOfTruthChecked: "source_of_truth_checked",
  testOutput: "test_output",
} as const;

export const TASK_EVIDENCE_KEYS = Object.freeze(Object.values(TASK_EVIDENCE_KEY));
type TaskEvidenceKey = (typeof TASK_EVIDENCE_KEYS)[number];

export function isTaskEvidenceKey(value: string): value is TaskEvidenceKey {
  return isOneOf(value, TASK_EVIDENCE_KEYS);
}

export const IMPLEMENTATION_DISCIPLINE_REQUIRED_EVIDENCE = Object.freeze([
  TASK_EVIDENCE_KEY.codeChange,
  TASK_EVIDENCE_KEY.testOutput,
  TASK_EVIDENCE_KEY.codeGraphUpdated,
] as const satisfies readonly TaskEvidenceKey[]);

export const ENGINEERING_DISCIPLINE_REVIEW_EVIDENCE = Object.freeze([
  TASK_EVIDENCE_KEY.sourceOfTruthChecked,
  TASK_EVIDENCE_KEY.hardcodedCouplingChecked,
  TASK_EVIDENCE_KEY.fallbackBehaviorChecked,
] as const satisfies readonly TaskEvidenceKey[]);

/** Creation-time default for implementation tasks; an explicit empty list opts out. */
export const IMPLEMENTATION_DEFAULT_REQUIRED_EVIDENCE = Object.freeze([
  ...IMPLEMENTATION_DISCIPLINE_REQUIRED_EVIDENCE,
  ...ENGINEERING_DISCIPLINE_REVIEW_EVIDENCE,
] as const satisfies readonly TaskEvidenceKey[]);

/** Reject category labels that carry no substantiating artifact or detail. */
export function isSubstantiatedEvidence(entry: string, categoryKeys: Iterable<string>): boolean {
  const trimmed = entry.trim();
  if (!trimmed) return false;
  for (const key of categoryKeys) {
    if (trimmed === key) return false;
  }
  return true;
}

/** A requirement is covered by its exact key or keyed nonempty detail. */
export function evidenceSatisfiesRequirement(entry: string, key: string): boolean {
  if (entry === key) return true;
  const prefix = `${key}:`;
  return entry.startsWith(prefix) && entry.slice(prefix.length).trim().length > 0;
}

export interface TaskEvidenceCoverage {
  readonly missing: readonly string[];
  readonly satisfied: readonly string[];
}

/** Project required evidence against recorded entries using the canonical matcher. */
export function summarizeTaskEvidenceCoverage(
  required: readonly string[],
  evidence: readonly string[],
): TaskEvidenceCoverage {
  const missing: string[] = [];
  const satisfied: string[] = [];
  for (const requirement of required) {
    (evidence.some((entry) => evidenceSatisfiesRequirement(entry, requirement))
      ? satisfied
      : missing).push(requirement);
  }
  return { missing, satisfied };
}
