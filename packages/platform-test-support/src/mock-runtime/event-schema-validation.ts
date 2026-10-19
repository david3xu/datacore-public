import { isRuntimeGraphEventType } from "@datacore/runtime-contracts/event-schemas";
import { normalizeRuntimeEventPayload } from "@datacore/runtime-contracts/event-normalization";
import { checkRuntimeEventPreconditions } from "@datacore/runtime-contracts/event-preconditions";
import { createSharedSchemaAssets } from "@datacore/runtime-contracts/schema-assets";
import { createSchemaRegistry } from "@datacore/runtime-contracts/schema-validation";

import { errorResponse } from "./helpers.ts";

const GRAPH_SCHEMA_EVENT_FIELDS = {
  event_id: "00000000-0000-7000-8000-000000000000",
  timestamp: "1970-01-01T00:00:00.000Z",
} as const;

const schemaRegistry = createSchemaRegistry(createSharedSchemaAssets());

export interface ValidatedExternalEventPayload {
  readonly content: string;
  readonly context?: Record<string, unknown>;
  readonly project: string;
  readonly source: string;
  readonly type: string;
}

export type ExternalEventPayloadValidation =
  | { readonly ok: true; readonly payload: ValidatedExternalEventPayload }
  | { readonly ok: false; readonly response: Response };

function rejected(message: string): ExternalEventPayloadValidation {
  return { ok: false, response: errorResponse(422, message) };
}

export function validateExternalEventPayload(
  rawPayload: Record<string, unknown>,
): ExternalEventPayloadValidation {
  const payload = normalizeRuntimeEventPayload(rawPayload);
  const preconditions = checkRuntimeEventPreconditions(payload);
  if (!preconditions.ok) return rejected(preconditions.issue.message);
  const { type } = preconditions;

  const validationPayload = isRuntimeGraphEventType(type)
    ? { ...payload, ...GRAPH_SCHEMA_EVENT_FIELDS }
    : payload;
  const errors = schemaRegistry.validateAgainst(
    `event-schemas/${type}.json`,
    validationPayload,
  );
  const first = errors[0];
  if (first) return rejected(first.message);

  return {
    ok: true,
    payload: {
      content: payload.content as string,
      context: payload.context as Record<string, unknown> | undefined,
      project: payload.project as string,
      source: payload.source as string,
      type,
    },
  };
}
