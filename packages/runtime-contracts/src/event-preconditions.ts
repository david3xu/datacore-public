import { RUNTIME_SUPPORTED_EVENT_TYPES } from "./event-schemas.ts";

const SUPPORTED_EVENT_TYPE_SET: ReadonlySet<string> = new Set(
  RUNTIME_SUPPORTED_EVENT_TYPES,
);
const SERVER_OWNED_FIELDS = ["event_id", "timestamp"] as const;

export type RuntimeEventPreconditionIssue =
  | { readonly kind: "missing_type"; readonly field: "type"; readonly message: string }
  | { readonly kind: "unsupported_type"; readonly type: string; readonly message: string }
  | { readonly kind: "missing_project"; readonly field: "project"; readonly message: string }
  | {
      readonly kind: "server_owned_field";
      readonly field: "event_id" | "timestamp";
      readonly message: string;
    };

export type RuntimeEventPreconditionResult =
  | { readonly ok: true; readonly type: string }
  | { readonly ok: false; readonly issue: RuntimeEventPreconditionIssue };

/** Check the envelope rules shared by Runtime and generic event append. */
export function checkRuntimeEventPreconditions(
  payload: Record<string, unknown>,
): RuntimeEventPreconditionResult {
  const rawType = payload.type;
  if (typeof rawType !== "string" || !rawType.trim()) {
    return {
      ok: false,
      issue: { kind: "missing_type", field: "type", message: 'Field "type" is required.' },
    };
  }

  const type = rawType.trim();
  if (!SUPPORTED_EVENT_TYPE_SET.has(type)) {
    return {
      ok: false,
      issue: { kind: "unsupported_type", type, message: "Unsupported event type." },
    };
  }
  if (payload.project === undefined) {
    return {
      ok: false,
      issue: {
        kind: "missing_project",
        field: "project",
        message: 'Field "project" is required.',
      },
    };
  }

  const serverOwnedField = SERVER_OWNED_FIELDS.find(
    (field) => payload[field] !== undefined,
  );
  if (serverOwnedField) {
    return {
      ok: false,
      issue: {
        kind: "server_owned_field",
        field: serverOwnedField,
        message: `Field "${serverOwnedField}" is server-owned.`,
      },
    };
  }

  return { ok: true, type };
}
