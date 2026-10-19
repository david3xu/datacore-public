// Normalize Runtime events before trace indexing and rendering.
import { isJsonObject } from "@datacore/runtime-contracts/json";
import type { JsonObject } from "../json.ts";

export interface RuntimeEvent {
  readonly event_id: string;
  readonly timestamp: string;
  readonly type: string;
  readonly source: string;
  readonly content?: string;
  readonly context?: JsonObject;
}

export interface EffectiveEventView {
  readonly context: JsonObject | undefined;
  readonly preservedContextUnavailable: boolean;
  readonly type: string;
}

export interface AgentEventView {
  readonly agent: string | undefined;
  readonly context: JsonObject | undefined;
  readonly type: string;
}

/**
 * Sources that are infrastructure, not agents. The bridge and coordinator
 * author dispatch events on behalf of the target agent.
 */
const INFRASTRUCTURE_SOURCES: ReadonlySet<string> = new Set([
  "coordinator-main",
  "host-worker-bridge",
]);

function migrationMetadataOf(event: RuntimeEvent): JsonObject | undefined {
  if (event.type !== "note") return undefined;
  const metadata = event.context?.metadata;
  if (!isJsonObject(metadata)) return undefined;
  return typeof metadata.migration_note === "string"
    && typeof metadata.original_event_id === "string"
    && typeof metadata.original_timestamp === "string"
    ? metadata
    : undefined;
}

function effectiveTypeFrom(storedType: string, migration: JsonObject | undefined): string {
  return readTrimmedContextString(migration, "original_type") ?? storedType;
}

function effectiveContextFrom(
  stored: JsonObject | undefined,
  migration: JsonObject | undefined,
): JsonObject | undefined {
  const originalContext = migration?.original_context;
  if (originalContext === null || originalContext === undefined) return stored;
  if (isJsonObject(originalContext)) return originalContext;
  if (typeof originalContext !== "string") return stored;
  try {
    const parsed: unknown = JSON.parse(originalContext);
    return isJsonObject(parsed) ? parsed : stored;
  } catch {
    return stored;
  }
}

export function effectiveEventView(event: RuntimeEvent): EffectiveEventView {
  const migration = migrationMetadataOf(event);
  const context = effectiveContextFrom(event.context, migration);
  return {
    context,
    preservedContextUnavailable: migration?.original_context !== undefined && context === event.context,
    type: effectiveTypeFrom(event.type, migration),
  };
}

export function readTrimmedContextString(
  context: JsonObject | undefined,
  key: string,
): string | undefined {
  const value = context?.[key];
  if (typeof value !== "string") return undefined;
  const normalized = value.trim();
  return normalized || undefined;
}

function agentFromContext(
  source: string,
  context: JsonObject | undefined,
): string | undefined {
  return readTrimmedContextString(context, "target_agent")
    ?? (INFRASTRUCTURE_SOURCES.has(source) ? undefined : source);
}

export function agentEventView(
  event: RuntimeEvent,
  effectiveView = effectiveEventView(event),
): AgentEventView {
  return {
    agent: agentFromContext(event.source, effectiveView.context),
    context: effectiveView.context,
    type: effectiveView.type,
  };
}

export function taskIdFromContext(context: JsonObject | undefined): string | undefined {
  return readTrimmedContextString(context, "task_id")
    ?? readTrimmedContextString(context, "work_id");
}

export function unassignedWorkflowReason(view: EffectiveEventView): string {
  if (view.preservedContextUnavailable) {
    return "preserved original_context is not parseable; task linkage may have been truncated";
  }
  return "effective context has no task_id or work_id";
}
