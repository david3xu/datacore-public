import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import { arrayOrEmpty, type JsonObject } from "../json.ts";
import { appendMapArrayValue } from "./collections.ts";
import {
  parseWorkerRunMetadata,
  WORKER_RUN_METADATA_TYPE,
  type WorkerRunMetadataV1,
} from "@datacore/platform-contracts";

/**
 * Truncation limits. Every cut is marked in the output: an unmarked truncation is
 * indistinguishable from a tool that returned nothing, which makes the trace
 * quietly misleading rather than merely abbreviated.
 */
const INPUT_LIMIT = 300;
const RESULT_LIMIT = 1_500;

export interface RunLogToolCall {
  readonly name: string;
  readonly toolUseId?: string;
  readonly input?: string;
  /** What the tool returned. The brief asks how tools responded, not only what was called. */
  readonly result?: string;
  readonly resultTruncated?: boolean;
  readonly inputTruncated?: boolean;
}

export interface RenderedRunLog {
  readonly file: string;
  readonly agent: string;
  readonly startedAt: string;
  readonly metadata?: WorkerRunMetadataV1;
  readonly metadataStatus: "verified" | "missing" | "invalid";
  readonly toolCalls: readonly RunLogToolCall[];
  readonly result?: string;
  readonly parsed: boolean;
}

/**
 * Filenames are `<agent>_<model>-<YYYYMMDDHHMMSS>[-<suffix>].log`. This parser
 * is a legacy/display fallback only; filename-derived identity is never trusted
 * for project or task attribution.
 */
function parseRunLogName(file: string): { readonly agent: string; readonly startedAt: string } | undefined {
  const name = basename(file).replace(/\.log$/, "");
  const match = /^(.+)-(\d{14})(?:-[a-zA-Z0-9]+)?$/.exec(name);
  if (!match) return undefined;
  const agent = match[1];
  const startedAt = match[2];
  if (agent === undefined || startedAt === undefined) return undefined;
  return { agent: agent.replace("_", "@"), startedAt };
}

/**
 * Tool calls and the final result from a Claude Code stream-json run log.
 *
 * Codex writes a plain transcript rather than JSON lines, so `parsed` is false
 * for those and the caller must fall back to quoting the transcript. Saying so
 * is the point: a section that silently renders nothing is indistinguishable
 * from an agent that did nothing.
 */
export function readRunLog(path: string): RenderedRunLog | undefined {
  const fileMeta = parseRunLogName(path);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return undefined;
  }

  const toolCalls: RunLogToolCall[] = [];
  const toolCallById = new Map<string, number>();
  let result: string | undefined;
  let sawTraceJson = false;
  let metadata: WorkerRunMetadataV1 | undefined;
  let metadataStatus: RenderedRunLog["metadataStatus"] = "missing";

  let firstRecord = true;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const isFirstRecord = firstRecord;
    firstRecord = false;
    if (!trimmed.startsWith("{")) continue;
    let parsed: JsonObject;
    try {
      const payload: unknown = JSON.parse(trimmed);
      if (!isJsonObject(payload)) continue;
      if (isFirstRecord && payload.type === WORKER_RUN_METADATA_TYPE) {
        metadata = parseWorkerRunMetadata(payload);
        metadataStatus = metadata ? "verified" : "invalid";
        continue;
      }
      parsed = payload;
    } catch {
      continue;
    }
    const type = parsed.type;
    if (type !== "assistant" && type !== "user" && type !== "system" && type !== "result") continue;
    sawTraceJson = true;
    const message = isJsonObject(parsed.message) ? parsed.message : undefined;
    for (const block of arrayOrEmpty(message?.content)) {
      if (!isJsonObject(block)) continue;
      if (block.type === "tool_use" && typeof block.name === "string") {
        const rawInput = block.input === undefined ? undefined : JSON.stringify(block.input);
        const toolUseId = typeof block.id === "string" && block.id.trim() ? block.id.trim() : undefined;
        toolCalls.push({
          name: block.name,
          input: rawInput === undefined ? undefined : rawInput.slice(0, INPUT_LIMIT),
          inputTruncated: rawInput !== undefined && rawInput.length > INPUT_LIMIT,
          ...(toolUseId ? { toolUseId } : {}),
        });
        if (toolUseId) toolCallById.set(toolUseId, toolCalls.length - 1);
      }
      // Results can arrive after multiple tool_use blocks. The protocol provides
      // tool_use_id for the join; attaching to "the latest call" corrupts
      // parallel-tool trajectories while still looking plausible.
      if (block.type === "tool_result" && typeof block.tool_use_id === "string") {
        const raw = typeof block.content === "string" ? block.content : JSON.stringify(block.content);
        const callIndex = toolCallById.get(block.tool_use_id);
        const call = callIndex === undefined ? undefined : toolCalls[callIndex];
        if (callIndex !== undefined && call !== undefined && call.result === undefined && typeof raw === "string") {
          toolCalls[callIndex] = {
            ...call,
            result: raw.slice(0, RESULT_LIMIT),
            resultTruncated: raw.length > RESULT_LIMIT,
          };
        }
      }
    }
    if (type === "result" && typeof parsed.result === "string") {
      result = parsed.result;
    }
  }

  const agent = metadata?.agent_id ?? fileMeta?.agent;
  const startedAt = metadata?.started_at ?? fileMeta?.startedAt;
  if (agent === undefined || startedAt === undefined) return undefined;
  return {
    agent,
    file: basename(path),
    ...(metadata ? { metadata } : {}),
    metadataStatus,
    parsed: sawTraceJson,
    result,
    startedAt,
    toolCalls,
  };
}

/** Structural shape the exact run-log join needs; callers pass richer objects. */
type JoinableRunLog = {
  readonly file: string;
  readonly metadata?: { readonly project: string; readonly task_id: string };
};

/** Index only exact project/task joins; never infer identity from filenames or agents. */
export function indexRunLogsByTask<T extends JoinableRunLog>(
  tasks: readonly Readonly<JsonObject>[],
  parsedLogs: readonly T[],
  project: string,
): ReadonlyMap<string, readonly T[]> {
  const taskIds = new Set<string>();
  for (const task of tasks) {
    if (typeof task.task_id !== "string") continue;
    const taskId = task.task_id.trim();
    if (taskId) taskIds.add(taskId);
  }
  if (!taskIds.size || !project.trim()) return new Map();

  const logsByTask = new Map<string, T[]>();
  for (const log of parsedLogs) {
    const taskId = log.metadata?.task_id;
    if (!taskId || log.metadata?.project !== project || !taskIds.has(taskId)) continue;
    appendMapArrayValue(logsByTask, taskId, log);
  }
  return logsByTask;
}

/** Run logs the bridge wrote, newest first. Missing directory yields []. */
export function collectRunLogs(runsDir: string): readonly string[] {
  if (!existsSync(runsDir)) return [];
  const candidates: { path: string; modifiedAt: number }[] = [];
  for (const name of readdirSync(runsDir)) {
    if (!name.endsWith(".log")) continue;
    const path = join(runsDir, name);
    candidates.push({ path, modifiedAt: statSync(path).mtimeMs });
  }
  return candidates.sort((a, b) => b.modifiedAt - a.modifiedAt).map(({ path }) => path);
}

/** Safe, reversible-enough path component for an opaque Runtime task id. */
export function trajectoryFileName(taskId: string): string {
  return `${encodeURIComponent(taskId)}.md`;
}
