import { readOptionalString } from "@datacore/lifecycle-vocabulary";
import { RUNTIME_EVENTS_PATH } from "@datacore/runtime-contracts/runtime-http-paths";
import { parseArgs as parseCompressArgs } from "../compression/args.ts";
import { buildBriefingEvent } from "../compression/briefing.ts";
import { fetchSourceEvents } from "../compression/source-events.ts";
import type { JsonObject } from "@datacore/runtime-contracts/json";
import { parsePositiveInteger } from "../shared/numeric.ts";
import { postJson } from "../shared/runtime-client.ts";
import { normalizeRuntimeUrl } from "../shared/runtime-url.ts";
import { stringList, workerSource, type MemoryCompressionTaskContext } from "./context.ts";

function workerLimit(env: Record<string, string>): number {
  const value = readOptionalString(env.DATACORE_MEMORY_COMPRESSION_LIMIT);
  if (!value) throw new Error("DATACORE_MEMORY_COMPRESSION_LIMIT is not set; workers must receive their compression limit explicitly.");
  return parsePositiveInteger(value, "DATACORE_MEMORY_COMPRESSION_LIMIT");
}

export function helperArgsForContext(options: {
  context: MemoryCompressionTaskContext;
  env: Record<string, string>;
  runtimeBaseUrl: string;
  token?: string;
  timeout: number;
}): string[] {
  const memory = options.context.memory_compression;
  const eventIds = stringList(memory.event_ids, "event_ids");
  const sourceEventIds = stringList(memory.source_event_ids, "source_event_ids");
  const requestedLimit = workerLimit(options.env);
  const limit = Math.min(100, Math.max(eventIds.length, sourceEventIds.length, requestedLimit));
  const argv = [
    "--runtime-url",
    options.runtimeBaseUrl,
    "--timeout",
    String(options.timeout),
    "--limit",
    String(limit),
    "--output-source",
    workerSource(options.env),
    "--strict",
  ];
  if (options.token) {
    argv.push("--token", options.token);
  }
  const project = readOptionalString(options.env.DATACORE_TASK_PROJECT);
  if (project) {
    argv.push("--project", project);
  }
  for (const currentEventId of eventIds) {
    argv.push("--event-id", currentEventId);
  }
  for (const [contextKey, flag] of [
    ["origin_session_id", "--origin-session-id"],
    ["task_id", "--task-id"],
    ["phase", "--phase"],
    ["source", "--source"],
    ["type", "--type"],
    ["content_hash", "--content-hash"],
    ["redaction_state", "--redaction-state"],
  ] as const) {
    const value = readOptionalString(memory[contextKey]);
    if (value) {
      argv.push(flag, value);
    }
  }
  return argv;
}

export async function buildAndWriteBriefing(options: {
  context: MemoryCompressionTaskContext;
  env: Record<string, string>;
  runtimeBaseUrl: string;
  token?: string;
  timeout: number;
}): Promise<JsonObject> {
  const args = parseCompressArgs(helperArgsForContext(options));
  const events = await fetchSourceEvents(args);
  if (events.length === 0) {
    throw new Error("No source observations matched the memory_compression task context.");
  }
  const briefing = buildBriefingEvent(events, args);
  return postJson(`${normalizeRuntimeUrl(options.runtimeBaseUrl)}${RUNTIME_EVENTS_PATH}`, options.token, briefing, options.timeout);
}
