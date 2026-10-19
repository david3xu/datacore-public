import { isJsonObject } from "@datacore/runtime-contracts/json";
import type { DispatchIntentRecord } from "./types";

export function readIntent(value: unknown): DispatchIntentRecord | null {
  if (!isJsonObject(value)) return null;

  const row = value;
  const context = row.context;
  if (
    typeof row.event_id !== "string" ||
    typeof row.project !== "string" ||
    !isJsonObject(context)
  ) {
    return null;
  }

  return {
    context,
    eventId: row.event_id,
    project: row.project,
  };
}

export function requiredContextString(
  context: Record<string, unknown>,
  field: string,
): string | null {
  const value = context[field];
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

export function selectIntent(
  rows: readonly unknown[],
  servedAgents: readonly string[] | undefined,
): DispatchIntentRecord | null | undefined {
  for (const row of rows) {
    const intent = readIntent(row);
    if (servedAgents === undefined || intent === null) return intent;

    const target = requiredContextString(intent.context, "target_agent");
    if (target === null || servedAgents.includes(target)) return intent;
  }
  return undefined;
}
