import { readOptionalString } from "@datacore/lifecycle-vocabulary";
import { isJsonObject, type JsonObject } from "@datacore/runtime-contracts/json";
import {
  COMPRESSION_SOURCES,
  ensureAllowed,
  MEMORY_EVENT_TYPES,
  MEMORY_KINDS,
  PHASES,
  REDACTION_STATES,
} from "../shared/memory-vocabulary.ts";
import { stableContentHash } from "../shared/stable-json.ts";
import { readStrictStringList } from "../shared/string-list.ts";
import { assertNoBlockedCaptureKeys } from "./safety.ts";
import type { CaptureArgs } from "./types.ts";

const PRESERVED_CONTEXT_KEYS = [
  "memory_kind",
  "origin_client",
  "origin_session_id",
  "worker_session_event_id",
  "task_id",
  "phase",
  "artifact_paths",
  "summary_of_event_ids",
  "content_hash",
  "compression_source",
  "redaction_state",
  "thread_id",
  "directed_to",
  "tag",
  "tags",
  "auth_mode",
  "authenticated_agent_id",
  "forwarded_agent_id",
] as const;

function firstOptionalString(...values: readonly unknown[]): string | undefined {
  for (const value of values) {
    const normalized = readOptionalString(value);
    if (normalized) return normalized;
  }
  return undefined;
}

function optionalList(value: unknown): string[] | undefined {
  return readStrictStringList(value, "List fields must be arrays of non-empty strings.");
}

function putContext(context: JsonObject, key: string, value: unknown): void {
  if (value !== undefined && value !== null) {
    context[key] = value;
  }
}

function readExistingContext(inputPayload: JsonObject): JsonObject {
  const rawContext = inputPayload.context ?? {};
  if (!isJsonObject(rawContext)) {
    throw new Error("context must be an object when provided.");
  }
  return rawContext;
}

function copyPreservedContext(existingContext: JsonObject): JsonObject {
  const context: JsonObject = {};
  for (const key of PRESERVED_CONTEXT_KEYS) {
    if (key in existingContext) {
      context[key] = existingContext[key];
    }
  }
  return context;
}

export function buildEvent(inputPayload: JsonObject, args: CaptureArgs): JsonObject {
  assertNoBlockedCaptureKeys(inputPayload);

  const eventType = ensureAllowed(
    "type",
    firstOptionalString(args.type, inputPayload.type) ?? "conversation",
    MEMORY_EVENT_TYPES,
  );
  const source = firstOptionalString(args.source, inputPayload.source);
  if (!source) {
    throw new Error("source is required.");
  }
  const content = firstOptionalString(args.content, inputPayload.content);
  if (!content) {
    throw new Error("content is required.");
  }
  const project = firstOptionalString(args.project, inputPayload.project);
  const existingContext = readExistingContext(inputPayload);

  const memoryKind = ensureAllowed(
    "memory_kind",
    firstOptionalString(args.memory_kind, inputPayload.memory_kind, existingContext.memory_kind) ?? "observation",
    MEMORY_KINDS,
  );
  const phase = ensureAllowed(
    "phase",
    firstOptionalString(args.phase, inputPayload.phase, existingContext.phase),
    PHASES,
  );
  const compressionSource = ensureAllowed(
    "compression_source",
    firstOptionalString(args.compression_source, inputPayload.compression_source, existingContext.compression_source) ?? "adapter",
    COMPRESSION_SOURCES,
  );
  const redactionState = ensureAllowed(
    "redaction_state",
    firstOptionalString(args.redaction_state, inputPayload.redaction_state, existingContext.redaction_state) ?? "unknown",
    REDACTION_STATES,
  );

  const context = copyPreservedContext(existingContext);

  putContext(context, "memory_kind", memoryKind);
  putContext(context, "origin_client", firstOptionalString(args.origin_client, inputPayload.origin_client, context.origin_client));
  putContext(context, "origin_session_id", firstOptionalString(args.origin_session_id, inputPayload.origin_session_id, context.origin_session_id));
  putContext(context, "worker_session_event_id", firstOptionalString(args.worker_session_event_id, inputPayload.worker_session_event_id, context.worker_session_event_id));
  putContext(context, "task_id", firstOptionalString(args.task_id, inputPayload.task_id, context.task_id));
  putContext(context, "phase", phase);
  putContext(context, "artifact_paths", optionalList(inputPayload.artifact_paths) || optionalList(context.artifact_paths));
  putContext(context, "summary_of_event_ids", optionalList(inputPayload.summary_of_event_ids) || optionalList(context.summary_of_event_ids));
  putContext(context, "compression_source", compressionSource);
  putContext(context, "redaction_state", redactionState);

  let contentHash = firstOptionalString(args.content_hash, inputPayload.content_hash, context.content_hash);
  if (!contentHash) {
    contentHash = stableContentHash({
      content,
      memory_kind: memoryKind,
      origin_client: context.origin_client,
      origin_session_id: context.origin_session_id,
      source,
      task_id: context.task_id,
      type: eventType,
    });
  }
  context.content_hash = contentHash;

  const event: JsonObject = { source, type: eventType, content, context };
  if (project) {
    event.project = project;
  }
  return event;
}
