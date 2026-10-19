// Project task-linked events and validate event-backed evidence requirements.
import { isObjectRecord, readOptionalString, readOptionalStringArray } from "../value-readers.ts";
import {
  evidenceSatisfiesRequirement,
  summarizeTaskEvidenceCoverage,
  TASK_EVIDENCE_KEY,
} from "./coverage.ts";

/** Match the supported task linkage fields on an event context. */
export function isTaskLinkedContext(
  context: Readonly<Record<string, unknown>> | undefined,
  taskId: string,
): boolean {
  if (readOptionalString(context?.task_id) === taskId) return true;
  if (
    readOptionalString(context?.work_kind) === "task" &&
    readOptionalString(context?.work_id) === taskId
  ) {
    return true;
  }

  const metadata = context?.metadata;
  if (!isObjectRecord(metadata)) return false;
  const fields = metadata;
  return (
    readOptionalString(fields.task_id) === taskId ||
    (readOptionalString(fields.work_kind) === "task" &&
      readOptionalString(fields.work_id) === taskId)
  );
}

export interface TaskEvidenceEvent {
  readonly context?: Readonly<Record<string, unknown>>;
  readonly type?: string;
}

export const GRAPH_BACKED_TASK_EVIDENCE_TYPES = Object.freeze({
  [TASK_EVIDENCE_KEY.codeGraphUpdated]: ["code_node", "code_edge"],
  [TASK_EVIDENCE_KEY.docCodeBridgeUpdated]: ["bridge_edge"],
  [TASK_EVIDENCE_KEY.docGraphUpdated]: ["doc_node", "doc_edge"],
} as const);

export const EVENT_BACKED_TASK_EVIDENCE_TYPES = Object.freeze({
  [TASK_EVIDENCE_KEY.lessonRef]: ["lesson"],
} as const);

export const STRUCTURED_TASK_GATE_CONTEXT_KEYS = Object.freeze({
  [TASK_EVIDENCE_KEY.architectureSecurityReviewGate]: "architecture_security_review_gate_v1",
  [TASK_EVIDENCE_KEY.contractGate]: "contract_gate_v1",
  [TASK_EVIDENCE_KEY.languageRuntimeGate]: "language_runtime_gate_v1",
  [TASK_EVIDENCE_KEY.researchGate]: "research_gate_v1",
} as const);

export type GraphBackedTaskEvidenceKey = keyof typeof GRAPH_BACKED_TASK_EVIDENCE_TYPES;
export type EventBackedTaskEvidenceKey = keyof typeof EVENT_BACKED_TASK_EVIDENCE_TYPES;
export type StructuredTaskGateEvidenceKey = keyof typeof STRUCTURED_TASK_GATE_CONTEXT_KEYS;

export function listTaskRequiredEvidence(events: readonly TaskEvidenceEvent[]): readonly string[] {
  const startEvent = events.find((event) => event.type === "task_start");
  return readOptionalStringArray(startEvent?.context?.required_evidence);
}

export function listTaskEvidenceEntries(
  events: readonly TaskEvidenceEvent[],
  additionalContext?: Readonly<Record<string, unknown>>,
): readonly string[] {
  const entries: string[] = [];
  for (const event of events) {
    entries.push(...readOptionalStringArray(event.context?.evidence));
  }
  entries.push(...readOptionalStringArray(additionalContext?.evidence));
  return entries;
}

export function findMissingRequiredTaskEvidence(
  events: readonly TaskEvidenceEvent[],
  additionalContext?: Readonly<Record<string, unknown>>,
): readonly string[] {
  return summarizeTaskEvidenceCoverage(
    listTaskRequiredEvidence(events),
    listTaskEvidenceEntries(events, additionalContext),
  ).missing;
}

export function missingStructuredTaskGateEvidence(
  events: readonly TaskEvidenceEvent[],
  additionalContext?: Readonly<Record<string, unknown>>,
): readonly StructuredTaskGateEvidenceKey[] {
  const required = listTaskRequiredEvidence(events);
  if (required.length === 0) return [];

  const evidence = new Set(listTaskEvidenceEntries(events, additionalContext));
  const contextKeys = new Set<string>();
  const contexts = [...events.map((event) => event.context), additionalContext];
  for (const context of contexts) {
    for (const [evidenceKey, contextKey] of Object.entries(STRUCTURED_TASK_GATE_CONTEXT_KEYS)) {
      const value = context?.[contextKey];
      if (isObjectRecord(value)) {
        contextKeys.add(evidenceKey);
      }
    }
  }

  return required.filter(
    (entry): entry is StructuredTaskGateEvidenceKey =>
      Object.hasOwn(STRUCTURED_TASK_GATE_CONTEXT_KEYS, entry) &&
      evidence.has(entry) &&
      !contextKeys.has(entry),
  );
}

export function isGraphBackedTaskEvidenceKey(value: string): value is GraphBackedTaskEvidenceKey {
  return Object.hasOwn(GRAPH_BACKED_TASK_EVIDENCE_TYPES, value);
}

export function isEventBackedTaskEvidenceKey(value: string): value is EventBackedTaskEvidenceKey {
  return Object.hasOwn(EVENT_BACKED_TASK_EVIDENCE_TYPES, value);
}

export function requiredDeclaredTaskEvidenceKeys<EvidenceKey extends string>(
  events: readonly TaskEvidenceEvent[],
  isEvidenceKey: (value: string) => value is EvidenceKey,
  additionalContext?: Readonly<Record<string, unknown>>,
): readonly EvidenceKey[] {
  const evidence = listTaskEvidenceEntries(events, additionalContext);
  return listTaskRequiredEvidence(events).filter(
    (entry): entry is EvidenceKey =>
      isEvidenceKey(entry) &&
      evidence.some((record) => evidenceSatisfiesRequirement(record, entry)),
  );
}

type TaskLinkedEvidenceSearchInput<EvidenceKey extends string> = {
  readonly additionalContext?: Readonly<Record<string, unknown>>;
  readonly events: readonly TaskEvidenceEvent[];
  readonly evidenceTypes: Readonly<Record<EvidenceKey, readonly string[]>>;
  readonly isEvidenceKey: (value: string) => value is EvidenceKey;
};

type TaskLinkedEvidenceMatcher = (
  acceptedTypes: readonly string[],
) => boolean | Promise<boolean>;

export function findMissingTaskLinkedEvidence<EvidenceKey extends string>(
  input: TaskLinkedEvidenceSearchInput<EvidenceKey> & {
    readonly hasMatchingEvent: (
      acceptedTypes: readonly string[],
    ) => boolean;
  },
): readonly EvidenceKey[];
export function findMissingTaskLinkedEvidence<EvidenceKey extends string>(
  input: TaskLinkedEvidenceSearchInput<EvidenceKey> & {
    readonly hasMatchingEvent: (
      acceptedTypes: readonly string[],
    ) => Promise<boolean>;
  },
): Promise<readonly EvidenceKey[]>;
export function findMissingTaskLinkedEvidence<EvidenceKey extends string>(
  input: TaskLinkedEvidenceSearchInput<EvidenceKey> & {
    readonly hasMatchingEvent: TaskLinkedEvidenceMatcher;
  },
): readonly EvidenceKey[] | Promise<readonly EvidenceKey[]> {
  const required = requiredDeclaredTaskEvidenceKeys(
    input.events,
    input.isEvidenceKey,
    input.additionalContext,
  );
  const missing: EvidenceKey[] = [];
  let index = 0;

  const visit = (): readonly EvidenceKey[] | Promise<readonly EvidenceKey[]> => {
    while (index < required.length) {
      const evidenceKey = required[index++]!;
      const matched = input.hasMatchingEvent(input.evidenceTypes[evidenceKey]);
      if (typeof matched === "boolean") {
        if (!matched) missing.push(evidenceKey);
        continue;
      }
      return matched.then((satisfied) => {
        if (!satisfied) missing.push(evidenceKey);
        return visit();
      });
    }
    return missing;
  };

  return visit();
}
