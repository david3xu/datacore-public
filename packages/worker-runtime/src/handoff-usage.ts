import { readFileSync, statSync } from "node:fs";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import { sleep as delay } from "@datacore/workspace-tooling/time";

import type { TailHandle, TailJsonlDeps, UsageRecordSnapshot } from "./handoff-types.ts";

/**
 * Parses one JSONL line into a UsageRecordSnapshot. Returns null on
 * any parse defect — the orchestrator treats malformed lines as
 * skippable (matches T4's "observability never blocks" posture).
 * Exported for tests.
 */
export function parseUsageRecord(line: string): UsageRecordSnapshot | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  return parseUsageRecordValue(parsed);
}

export function parseUsageRecordValue(value: unknown): UsageRecordSnapshot | null {
  if (!isJsonObject(value)) return null;
  const ts = value.ts;
  const requestId = value.request_id;
  if (typeof ts !== "string" || typeof requestId !== "string") return null;
  const wsidRaw = value.worker_session_id;
  const workerSessionId =
    typeof wsidRaw === "string" && wsidRaw.length > 0 ? wsidRaw : null;
  const inputRaw = value.input_tokens;
  const outputRaw = value.output_tokens;
  const inputTokens = typeof inputRaw === "number" ? inputRaw : null;
  const outputTokens = typeof outputRaw === "number" ? outputRaw : null;
  return {
    ts,
    request_id: requestId,
    worker_session_id: workerSessionId,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
  };
}

/**
 * Pure predicate: should the orchestrator trigger a handoff given
 * the current cumulative tokens and the threshold?
 * Returns true when cumulative >= threshold AND threshold > 0.
 * Exported for tests.
 */
export function shouldTriggerHandoff(
  cumulativeTokens: number,
  thresholdTokens: number,
): boolean {
  if (thresholdTokens <= 0) return false;
  return cumulativeTokens >= thresholdTokens;
}

function defaultStatSize(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

function defaultReadFile(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

/**
 * Tails a JSONL file polling for new content. On each new line that
 * parses successfully, invokes onRecord. Returns a "stop" function
 * the caller invokes to end the tail. Designed for the orchestrator
 * to consume — the public surface is orchestrateHandoff below.
 *
 * Pure-ish: dependencies (sleep, file IO) are injectable so
 * tests can advance virtual time and feed synthetic content.
 */

export function tailJsonl(
  path: string,
  pollIntervalMs: number,
  onRecord: (r: UsageRecordSnapshot) => void,
  deps: TailJsonlDeps = {},
): TailHandle {
  const sleep = deps.sleep ?? delay;
  const statSize = deps.statSize ?? defaultStatSize;
  const readFile = deps.readFile ?? defaultReadFile;

  let running = true;
  // lastConsumedByte is the offset of the first byte we have NOT
  // yet emitted as a complete line. Cheap and correct: each poll
  // re-reads the whole file, slices off [lastConsumedByte:], splits
  // on \n, processes complete lines, and advances lastConsumedByte
  // past them. The trailing partial fragment stays unconsumed and
  // is naturally picked up next poll once it terminates in \n.
  let lastConsumedByte = 0;
  const stop = (): void => {
    running = false;
  };
  const done = (async (): Promise<void> => {
    while (running) {
      deps.onPoll?.(new Date().toISOString());
      const size = statSize(path);
      // P0-7 (2026-06-09): detect file shrink (rotation by the cost
      // middleware, or external truncation) and reset our offset so
      // we re-read from the start of the new file. Otherwise the
      // tail would silently skip the entire new JSONL until its size
      // grew past the prior offset — losing every record in between.
      if (size < lastConsumedByte) {
        lastConsumedByte = 0;
      }
      if (size > lastConsumedByte) {
        const text = readFile(path);
        const unconsumed = text.slice(lastConsumedByte);
        const lastNewline = unconsumed.lastIndexOf("\n");
        if (lastNewline >= 0) {
          // Everything up through the last \n is complete lines.
          const completeChunk = unconsumed.slice(0, lastNewline);
          // Advance offset past those complete lines (including the \n).
          lastConsumedByte += lastNewline + 1;
          for (const line of completeChunk.split("\n")) {
            const rec = parseUsageRecord(line);
            if (rec) onRecord(rec);
          }
        }
        // If no newline yet, this poll consumed no complete lines.
        // The partial fragment stays in [lastConsumedByte:] for next poll.
      }
      if (running) await sleep(pollIntervalMs);
    }
  })();
  return { stop, done };
}
