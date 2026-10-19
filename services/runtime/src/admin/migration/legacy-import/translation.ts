import { v5 as uuidv5 } from "uuid";
import {
  isTaskStatus,
  readOptionalString as trimmedString,
  type TaskStatus,
} from "@datacore/lifecycle-vocabulary";

import { isDatacoreError } from "../../../platform/errors/index.js";
import { buildEnvelope } from "../../../platform/events/envelope.js";
import { isPlainJsonObject as isPlainObject } from "@datacore/runtime-contracts/json";
import {
  appendQuarantine,
  loadRawRecords,
  normalizeRecord,
  type LegacyImportQuarantineEntry,
  type ParsedLegacyRecord,
} from "./input.js";

const IMPORT_NAMESPACE = "2c2e9676-33f2-4a90-9ddf-ae28f3369a1c";
interface ProjectResolution {
  readonly project: string;
  readonly source: string;
}

export interface TranslatedLegacyEvent {
  readonly content: string;
  readonly context?: Record<string, unknown>;
  readonly eventId: string;
  readonly project: string;
  readonly source: string;
  readonly timestamp: string;
  readonly type: string;
}

interface TranslationState {
  readonly seedMissingTasks: boolean;
  readonly seenTaskKeys: Set<string>;
}

interface LegacyTranslationReport {
  readonly events: readonly TranslatedLegacyEvent[];
  readonly filesRead: number;
  readonly quarantined: readonly LegacyImportQuarantineEntry[];
  readonly recordsRead: number;
  readonly translatedEvents: number;
}

interface LegacyTranslationOptions {
  readonly importProject: string;
  readonly inputPaths: readonly string[];
  readonly seedMissingTasks?: boolean;
}

type TaskTerminalType = "task_block" | "task_fail" | "task_complete";

interface TaskTransition {
  readonly eventType?: TaskTerminalType;
  readonly defaultStatus: TaskStatus;
}

function normalizeTaskStatus(
  rawStatus: unknown,
  fallback: TaskStatus,
): TaskStatus {
  const normalized = trimmedString(rawStatus)?.toLowerCase();
  if (!normalized) {
    return fallback;
  }

  switch (normalized) {
    case "open":
      return "created";
    case "updated":
      return "in_progress";
    case "done":
    case "closed":
      return "completed";
    default:
      return isTaskStatus(normalized) ? normalized : fallback;
  }
}

function taskTransition(rawType: string): TaskTransition {
  switch (rawType) {
    case "task_assigned":
      return { defaultStatus: "assigned" };
    case "task_blocked":
      return { eventType: "task_block", defaultStatus: "blocked" };
    case "task_failed":
      return { eventType: "task_fail", defaultStatus: "failed" };
    case "task_completed":
    case "task_complete":
      return { eventType: "task_complete", defaultStatus: "completed" };
    default:
      return { defaultStatus: "in_progress" };
  }
}

function derivedEventId(eventId: string, suffix: string): string {
  return uuidv5(`${eventId}:${suffix}`, IMPORT_NAMESPACE);
}

function offsetTimestamp(timestamp: string, milliseconds: number): string {
  return new Date(Date.parse(timestamp) + milliseconds).toISOString();
}

function validationFailureReason(error: unknown, candidate: TranslatedLegacyEvent): string {
  if (!(error instanceof Error)) {
    return "validation_failed";
  }

  const detail =
    "detail" in error && isPlainObject(error.detail)
      ? error.detail
      : undefined;
  const field = trimmedString(detail?.field);
  const schemaType = trimmedString(detail?.type);
  const message = error.message;

  const parts = [
    "validation_failed",
    schemaType ? `schema=${schemaType}` : undefined,
    `candidate=${candidate.type}`,
    field ? `field=${field}` : undefined,
    message ? `message=${message}` : undefined,
  ].filter((part): part is string => Boolean(part));

  return parts.join(":");
}

function taskIdFromContext(context: Record<string, unknown> | undefined): string | undefined {
  return trimmedString(context?.task_id);
}

function taskIdFromThreadId(context: Record<string, unknown> | undefined): string | undefined {
  const threadId = trimmedString(context?.thread_id);
  if (!threadId) {
    return undefined;
  }

  const match = /^q-([A-Za-z0-9]+-[A-Za-z0-9]+)-\d+$/u.exec(threadId);
  return match?.[1];
}

function projectFromTaskId(taskId: string): string {
  if (/^(DC|DEV|RT)-/i.test(taskId)) {
    return "datacore";
  }
  if (/^MB-/i.test(taskId)) {
    return "memobridge";
  }
  if (/^SBP-/i.test(taskId)) {
    return "syntion-business-platform";
  }
  if (/^(R\d+|OC-)/i.test(taskId)) {
    return "openclaw";
  }
  return "other";
}

function resolveProject(
  record: ParsedLegacyRecord,
  importProject: string,
): ProjectResolution {
  if (record.project) {
    return {
      project: record.project,
      source: "top_level",
    };
  }

  const contextProject = trimmedString(record.context?.project);
  if (contextProject) {
    return {
      project: contextProject,
      source: "context",
    };
  }

  const taskId = taskIdFromContext(record.context);
  if (taskId) {
    return {
      project: projectFromTaskId(taskId),
      source: "task_prefix",
    };
  }

  const threadTaskId = taskIdFromThreadId(record.context);
  if (threadTaskId) {
    return {
      project: projectFromTaskId(threadTaskId),
      source: "thread_prefix",
    };
  }

  if (record.source === "openclaw") {
    return {
      project: "openclaw",
      source: "source_default",
    };
  }

  return {
    project: importProject,
    source: "legacy_import_default",
  };
}

function withImportMeta(
  context: Record<string, unknown> | undefined,
  record: ParsedLegacyRecord,
  projectResolution: ProjectResolution,
  extraContext: Record<string, unknown> = {},
  importMetaExtra: Record<string, unknown> = {},
): Record<string, unknown> {
  const next: Record<string, unknown> = {
    ...(context ?? {}),
    ...extraContext,
    import_meta: {
      original_event_id: record.eventId,
      original_source: record.rawSource,
      original_timestamp: record.rawTimestamp,
      original_type: record.rawType,
      project_source: projectResolution.source,
      snapshot_kind: "legacy",
      ...importMetaExtra,
    },
  };

  if (record.rawType !== "note") {
    next.legacy_type = record.rawType;
  }

  return next;
}

function pickDefinedFields(
  source: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const key of keys) {
    const value = source[key];
    if (value !== undefined) picked[key] = value;
  }
  return picked;
}

function taskKey(project: string, taskId: string): string {
  return `${project}:${taskId}`;
}

function seedTaskRecord(
  record: ParsedLegacyRecord,
  taskId: string,
  status: string,
): ParsedLegacyRecord {
  return {
    ...record,
    context: {
      ...(record.context ?? {}),
      status,
      summary: trimmedString(record.context?.summary) ?? record.content,
      task_id: taskId,
    },
  };
}

function sanitizeImportedTaskContext(
  base: Record<string, unknown> | undefined,
  record: ParsedLegacyRecord,
  projectResolution: ProjectResolution,
  additions: Record<string, unknown> = {},
): Record<string, unknown> {
  const { synthetic, ...topLevelAdditions } = additions;
  const merged = withImportMeta(
    base,
    record,
    projectResolution,
    topLevelAdditions,
    synthetic === undefined ? {} : { synthetic },
  );
  const allowedKeys = [
    "assigned_to",
    "auth_mode",
    "authenticated_agent_id",
    "decision_ref",
    "depends_on",
    "evidence",
    "forwarded_agent_id",
    "import_meta",
    "legacy_type",
    "parent_task_id",
    "phase",
    "required_evidence",
    "review_for",
    "review_verdict",
    "rework_of",
    "status",
    "summary",
    "task_id",
    "task_type",
  ] as const;

  return pickDefinedFields(merged, allowedKeys);
}

function sanitizeImportedMemoryContext(
  base: Record<string, unknown> | undefined,
  record: ParsedLegacyRecord,
  projectResolution: ProjectResolution,
  extraContext: Record<string, unknown> = {},
): Record<string, unknown> | undefined {
  const merged = withImportMeta(base, record, projectResolution, extraContext);
  const allowedKeys = [
    "artifact_paths",
    "authenticated_agent_id",
    "auth_mode",
    "compression_source",
    "content_hash",
    "directed_to",
    "forwarded_agent_id",
    "import_meta",
    "legacy_tool",
    "legacy_type",
    "memory_kind",
    "origin_client",
    "origin_session_id",
    "phase",
    "rationale",
    "redaction_state",
    "summary_of_event_ids",
    "tag",
    "tags",
    "task_id",
    "thread_id",
    "worker_session_event_id",
  ] as const;

  const next = pickDefinedFields(merged, allowedKeys);

  return Object.keys(next).length > 0 ? next : undefined;
}

function translatedCandidate(
  record: ParsedLegacyRecord,
  projectResolution: ProjectResolution,
  type: string,
  context: Record<string, unknown> | undefined,
  eventId = record.eventId,
  timestamp = record.timestamp,
): TranslatedLegacyEvent {
  return {
    content: record.content,
    context,
    eventId,
    project: projectResolution.project,
    source: record.source,
    timestamp,
    type,
  };
}

function taskStartCandidate(
  record: ParsedLegacyRecord,
  projectResolution: ProjectResolution,
  eventId: string,
  timestamp: string,
): TranslatedLegacyEvent {
  const context = sanitizeImportedTaskContext(
    record.context,
    record,
    projectResolution,
    { synthetic: eventId !== record.eventId },
  );
  return translatedCandidate(
    record,
    projectResolution,
    "task_start",
    context,
    eventId,
    timestamp,
  );
}

function taskTransitionCandidate(
  record: ParsedLegacyRecord,
  projectResolution: ProjectResolution,
  taskId: string,
  type: "task_update" | "task_complete" | "task_block" | "task_fail",
  status: string,
  eventId: string,
  timestamp: string,
): TranslatedLegacyEvent {
  const context = sanitizeImportedTaskContext(record.context, record, projectResolution, {
    status,
    task_id: taskId,
    synthetic: eventId !== record.eventId,
  });

  return translatedCandidate(record, projectResolution, type, context, eventId, timestamp);
}

function noteCandidate(
  record: ParsedLegacyRecord,
  projectResolution: ProjectResolution,
  type: "note" | "conversation" | "session_briefing" | "decision" | "lesson" | "question" | "answer",
  extraContext: Record<string, unknown> = {},
): TranslatedLegacyEvent {
  const context =
    type === "note" ||
    type === "conversation" ||
    type === "session_briefing" ||
    type === "decision" ||
    type === "lesson"
      ? sanitizeImportedMemoryContext(
          record.context,
          record,
          projectResolution,
          extraContext,
        )
      : withImportMeta(record.context, record, projectResolution, extraContext);

  return translatedCandidate(record, projectResolution, type, context);
}

function reviewIndicatesRework(record: ParsedLegacyRecord): boolean {
  const verdict = trimmedString(record.context?.verdict)?.toLowerCase();
  if (verdict === "fail" || verdict === "failed" || verdict === "rework") {
    return true;
  }

  const content = record.content.toLowerCase();
  return (
    content.includes("sent back for rework") ||
    content.includes("needs rework") ||
    content.includes(" rework") ||
    content.includes("review — fail") ||
    content.includes("review - fail")
  );
}

function translateRecord(
  record: ParsedLegacyRecord,
  importProject: string,
  state: TranslationState,
): TranslatedLegacyEvent[] | { readonly reason: string } {
  const projectResolution = resolveProject(record, importProject);
  const taskId = taskIdFromContext(record.context);
  const taskSeen =
    taskId !== undefined && state.seenTaskKeys.has(taskKey(projectResolution.project, taskId));

  switch (record.rawType) {
    case "conversation":
    case "session_briefing":
    case "decision":
    case "lesson":
    case "question":
    case "answer":
    case "note":
      return [noteCandidate(record, projectResolution, record.rawType)];
    case "action":
    case "insight":
    case "problem":
    case "doc_updated":
    case "milestone":
    case "proposal":
    case "test":
    case "builder_summary":
      return [noteCandidate(record, projectResolution, "note")];
    case "task_created": {
      if (!taskId) {
        return { reason: "task_event_missing_task_id" };
      }
      state.seenTaskKeys.add(taskKey(projectResolution.project, taskId));
      return [
        taskStartCandidate(
          seedTaskRecord(
            record,
            taskId,
            normalizeTaskStatus(record.context?.status, "created"),
          ),
          projectResolution,
          record.eventId,
          record.timestamp,
        ),
      ];
    }
    case "task_assigned":
    case "task_started":
    case "task_progress":
    case "task_update":
    case "task_updated":
    case "task_completed":
    case "task_complete":
    case "task_blocked":
    case "task_failed": {
      if (!taskId) {
        return { reason: "task_event_missing_task_id" };
      }

      const transition = taskTransition(record.rawType);
      const terminalType = transition.eventType;
      const normalizedStatus = normalizeTaskStatus(record.context?.status, transition.defaultStatus);
      const candidates: TranslatedLegacyEvent[] = [];

      if (!taskSeen && state.seedMissingTasks) {
        candidates.push(
          taskStartCandidate(
            seedTaskRecord(record, taskId, normalizedStatus),
            projectResolution,
            terminalType !== undefined
              ? derivedEventId(record.eventId, "seed-start")
              : record.eventId,
            record.timestamp,
          ),
        );
        state.seenTaskKeys.add(taskKey(projectResolution.project, taskId));
      }

      if (terminalType !== undefined) {
        candidates.push(
          taskTransitionCandidate(
            record,
            projectResolution,
            taskId,
            terminalType,
            normalizedStatus,
            record.eventId,
            !taskSeen ? offsetTimestamp(record.timestamp, 1) : record.timestamp,
          ),
        );
      } else if (taskSeen) {
        candidates.push(
          taskTransitionCandidate(
            record,
            projectResolution,
            taskId,
            "task_update",
            normalizedStatus,
            record.eventId,
            record.timestamp,
          ),
        );
      }

      return candidates;
    }
    case "task_review":
    case "task_reviewed": {
      if (!taskId) {
        return { reason: "task_event_missing_task_id" };
      }

      const candidates = [
        noteCandidate(record, projectResolution, "note"),
      ];

      if (reviewIndicatesRework(record)) {
        if (!taskSeen && state.seedMissingTasks) {
          candidates.push(
            taskStartCandidate(
              seedTaskRecord(record, taskId, "in_progress"),
              projectResolution,
              derivedEventId(record.eventId, "review-seed-start"),
              record.timestamp,
            ),
          );
          state.seenTaskKeys.add(taskKey(projectResolution.project, taskId));
        }

        candidates.push(
          taskTransitionCandidate(
            record,
            projectResolution,
            taskId,
            "task_update",
            "rework",
            derivedEventId(record.eventId, "rework"),
            offsetTimestamp(record.timestamp, 1),
          ),
        );
      }

      return candidates;
    }
    default:
      return [noteCandidate(record, projectResolution, "note")];
  }
}

function sortParsedRecords(records: ParsedLegacyRecord[]): ParsedLegacyRecord[] {
  return [...records].sort((left, right) => {
    if (left.timestamp !== right.timestamp) {
      return left.timestamp.localeCompare(right.timestamp);
    }

    return left.eventId.localeCompare(right.eventId);
  });
}

export function translateLegacySnapshot(
  options: LegacyTranslationOptions,
): LegacyTranslationReport {
  const quarantined: LegacyImportQuarantineEntry[] = [];
  const loaded = loadRawRecords(options.inputPaths, quarantined);
  const parsed: ParsedLegacyRecord[] = [];

  for (const record of loaded.records) {
    const normalized = normalizeRecord(record.input, record.raw);
    if ("reason" in normalized) {
      appendQuarantine(quarantined, record.input, normalized.reason, record.raw);
      continue;
    }
    parsed.push(normalized);
  }

  const state: TranslationState = {
    seedMissingTasks: options.seedMissingTasks ?? true,
    seenTaskKeys: new Set<string>(),
  };
  const events: TranslatedLegacyEvent[] = [];
  let translatedEvents = 0;

  for (const record of sortParsedRecords(parsed)) {
    const translation = translateRecord(record, options.importProject, state);
    if ("reason" in translation) {
      appendQuarantine(quarantined, record.input, translation.reason, record.raw);
      continue;
    }

    for (const candidate of translation) {
      translatedEvents += 1;
      try {
        buildEnvelope(
          {
            content: candidate.content,
            context: candidate.context,
            project: candidate.project,
            source: candidate.source,
            type: candidate.type,
          },
          {
            eventId: candidate.eventId,
            timestamp: candidate.timestamp,
          },
        );
        events.push(candidate);
      } catch (error) {
        appendQuarantine(
          quarantined,
          record.input,
          validationFailureReason(error, candidate),
          record.raw,
        );
      }
    }
  }

  return {
    events,
    filesRead: loaded.filesRead,
    quarantined,
    recordsRead: loaded.records.length,
    translatedEvents,
  };
}
