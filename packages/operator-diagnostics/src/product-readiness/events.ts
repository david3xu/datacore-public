import { readFileSync } from "node:fs";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import { appendJsonl, type JsonObject } from "../json.ts";
import { errorMessage } from "@datacore/workspace-tooling/error-message";

export type ProductReadinessStatus = "pass" | "fail";
export type ProductReadinessSeverity = "blocked" | "warning" | "info";
export type ProductReadinessVerdict = "ready" | "warning" | "blocked";

export interface ProductReadinessEvent {
  readonly gate: string;
  readonly status: ProductReadinessStatus;
  readonly severity: ProductReadinessSeverity;
  readonly message: string;
}

export type ReadinessEventRecord = JsonObject & ProductReadinessEvent;

function isReadinessEventRecord(payload: JsonObject): payload is ReadinessEventRecord {
  return typeof payload.gate === "string" &&
    (payload.status === "pass" || payload.status === "fail") &&
    (payload.severity === "blocked" || payload.severity === "warning" || payload.severity === "info") &&
    typeof payload.message === "string";
}

export interface ProductReadinessSummary<Event extends ProductReadinessEvent = ProductReadinessEvent> {
  readonly verdict: ProductReadinessVerdict;
  readonly counts: {
    readonly passed: number;
    readonly blocked: number;
    readonly warnings: number;
    readonly total: number;
  };
  readonly failures: readonly Event[];
}

export function recordReadinessEvent<Event extends ProductReadinessEvent>(
  eventsPath: string,
  event: Event,
  retainedEvents?: Event[],
): void {
  retainedEvents?.push(event);
  appendJsonl(eventsPath, event, Object.keys(event).sort());
}

export function readReadinessEvents(eventsPath: string): ReadinessEventRecord[] {
  const text = readFileSync(eventsPath, "utf8");
  const events: ReadinessEventRecord[] = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    let payload: unknown;
    try {
      payload = JSON.parse(line);
    } catch (error) {
      throw new Error(`${eventsPath}:${index + 1}: invalid JSON: ${errorMessage(error)}`);
    }
    if (!isJsonObject(payload)) {
      throw new Error(`${eventsPath}:${index + 1}: expected JSON object`);
    }
    if (!isReadinessEventRecord(payload)) {
      throw new Error(`${eventsPath}:${index + 1}: expected readiness event fields`);
    }
    events.push(payload);
  }
  return events;
}

export function summarizeReadinessEvents<Event extends ProductReadinessEvent>(
  events: readonly Event[],
  ciMode: boolean,
): ProductReadinessSummary<Event> {
  const blocked: Event[] = [];
  const warnings: Event[] = [];
  let passed = 0;
  for (const event of events) {
    if (event.status === "pass") {
      passed += 1;
    } else if (event.status === "fail") {
      if (event.severity === "blocked") blocked.push(event);
      else if (event.severity === "warning") warnings.push(event);
    }
  }
  const verdict = blocked.length > 0 ? "blocked" : warnings.length > 0 ? (ciMode ? "blocked" : "warning") : "ready";
  return {
    verdict,
    counts: {
      passed,
      blocked: blocked.length,
      warnings: warnings.length,
      total: events.length,
    },
    failures: [...blocked, ...warnings],
  };
}
