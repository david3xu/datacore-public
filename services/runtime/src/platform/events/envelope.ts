import { v7 as uuidv7 } from "uuid";
import {
  RUNTIME_SUPPORTED_EVENT_TYPES,
  isRuntimeGraphEventType,
  isRuntimeTaskEventType,
} from "@datacore/runtime-contracts/event-schemas";
import { normalizeRuntimeEventPayload } from "@datacore/runtime-contracts/event-normalization";
import { checkRuntimeEventPreconditions } from "@datacore/runtime-contracts/event-preconditions";

import { ConfigurationError } from "../errors/index.js";
import {
  createValidationService,
  firstSchemaValidationError,
  toSchemaValidationConfigurationError,
  validationFieldFromPath,
  type ValidationError,
  type ValidationService,
} from "../validation/index.js";

// One validation service per process, loaded eagerly at module init from
// contracts/. This keeps the hot path allocation-free and ensures the
// runtime fails loudly at startup if a schema file is malformed.
const validation: ValidationService = createValidationService();

export interface EventContext {
  [key: string]: unknown;
}

export interface StoredEvent {
  readonly content: string;
  readonly context?: EventContext;
  readonly eventId: string;
  readonly project: string;
  readonly source: string;
  readonly timestamp: string;
  readonly type: string;
}

interface EnvelopeOptions {
  readonly eventId?: string;
  readonly timestamp?: string;
}

function schemaKeyForType(type: string): string {
  return `event-schemas/${type}.json`;
}

function validationRemediation(
  primary: ValidationError,
  type: string,
): Record<string, unknown> | undefined {
  const field = validationFieldFromPath(primary.path);
  const keyword = primary.detail?.keyword;

  if (field?.startsWith("context.evidence") || field?.startsWith("context.required_evidence")) {
    return {
      action_required:
        "Send task evidence fields as arrays of non-empty strings, not objects or nested records.",
      allowed_shape: {
        context: {
          evidence: ["string"],
          required_evidence: ["string"],
        },
      },
      example: {
        context: {
          evidence: [
            "code_change: services/runtime/src/transport/mcp/mcp-helpers.ts",
            "test_output: bun test tests/platform/tasks-lifecycle.test.ts ... 0 fail",
          ],
          required_evidence: ["code_change", "test_output"],
        },
      },
      remediation_kind: "evidence_array_strings_required",
    };
  }

  if (field?.startsWith("context.") && keyword === "additionalProperties") {
    // The authoritative context key set lives in the context schema this event
    // type $refs, not in this file. Enumerating it here created a second source
    // of truth that drifted: task events were told `artifact_paths` was allowed
    // when it is memory-context only, while `decision_ref` — the key the
    // implementation readiness gate actually reads — went unmentioned. Report
    // only the keys both context schemas share and point at the real schema.
    const isTaskEvent = isRuntimeTaskEventType(type);
    return {
      action_required:
        "Remove unsupported top-level context keys or move caller-owned workflow data under context.metadata.",
      allowed_shape: {
        context: {
          metadata: { caller_owned_key: "value" },
          phase: "research|design|decision|implementation|review|rework|close",
          task_id: "string",
        },
      },
      authoritative_schema: schemaKeyForType(type),
      example: {
        context: {
          metadata: {
            linked_decision: "decision-event-id",
          },
          phase: "decision",
          task_id: "task-needing-context",
        },
        type,
      },
      remediation_kind: "context_metadata_required",
      ...(isTaskEvent
        ? {
            task_context_note:
              "Task events also accept the documented lifecycle keys in the referenced schema, including decision_ref, depends_on, evidence, required_evidence, review_verdict and status. decision_ref is the key the implementation readiness gate reads; a separate decision event carrying context.task_id does not satisfy that gate.",
          }
        : {}),
    };
  }

  return undefined;
}

function toConfigurationError(
  errors: readonly ValidationError[],
  type: string,
): ConfigurationError {
  const primary = firstSchemaValidationError(errors);
  const remediation = validationRemediation(primary, type);
  return toSchemaValidationConfigurationError(errors, {
    extraDetail: {
      ...(remediation ? { remediation } : {}),
      type,
    },
  });
}

export function buildEnvelope(
  rawPayload: Record<string, unknown>,
  options: EnvelopeOptions = {},
): StoredEvent {
  const payload = normalizeRuntimeEventPayload(rawPayload);
  const preconditions = checkRuntimeEventPreconditions(payload);
  if (!preconditions.ok) {
    const { issue } = preconditions;
    const detail =
      issue.kind === "unsupported_type"
        ? { supported_types: [...RUNTIME_SUPPORTED_EVENT_TYPES], type: issue.type }
        : { field: issue.field };
    throw new ConfigurationError(issue.message, 422, detail);
  }
  const { type } = preconditions;

  const eventId = options.eventId ?? uuidv7();
  const timestamp = options.timestamp ?? new Date().toISOString();
  const validationPayload = isRuntimeGraphEventType(type)
    ? {
        ...payload,
        event_id: eventId,
        timestamp,
      }
    : payload;

  // Every other constraint — required fields, minLength, enum on task
  // status, and $ref resolution for task context — is enforced by the
  // published schema under contracts/. Graph-family schemas validate
  // against the full stored envelope shape, so validation injects the
  // generated server-owned fields rather than requiring callers to send
  // them.
  const errors = validation.validateAgainst(schemaKeyForType(type), validationPayload);
  if (errors.length > 0) {
    throw toConfigurationError(errors, type);
  }

  // At this point we know the payload is well-formed. Narrow and
  // normalize. All reads below are safe because the schema verified
  // their type and minLength where present.
  const source = (payload.source as string).trim();
  const content = (payload.content as string).trim();
  const normalizedProject = payload.project as string;
  const project = normalizedProject.trim();
  const context = payload.context as EventContext | undefined;

  return {
    content,
    context,
    eventId,
    project,
    source,
    timestamp,
    type,
  };
}
