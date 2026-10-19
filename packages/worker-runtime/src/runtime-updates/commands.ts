import {
  REVIEW_VERDICTS,
  isReviewVerdict,
  type ReviewVerdict,
} from "@datacore/lifecycle-vocabulary";
import { parseOptionEntries, parseTrueBoolean } from "@datacore/workspace-tooling/cli-args";

import {
  appendWorkerSessionEvent,
  recordReviewVerdict,
  updateTaskFromPayloadFile,
} from "./operations.ts";
import type {
  AppendWorkerSessionEventInput,
  RecordReviewVerdictInput,
  UpdateTaskFromPayloadFileInput,
} from "./types.ts";

const WORKER_ARGUMENT_OPTIONS = {
  allowOptionLikeValue: true,
  separatorBehavior: "option",
} as const;

function parseWorkerArguments(argv: readonly string[]): Record<string, string> {
  return parseOptionEntries(argv, WORKER_ARGUMENT_OPTIONS).values;
}

function requireValue(
  values: Record<string, string>,
  key: string,
  fallback?: string,
): string {
  const value = values[key] ?? fallback;
  if (!value) throw new Error(`${key} is required`);
  return value;
}

function readReviewVerdict(value: string): ReviewVerdict {
  if (isReviewVerdict(value)) return value;
  throw new Error(`--verdict must be one of: ${REVIEW_VERDICTS.join(", ")}`);
}

function readSessionState(
  value: string | undefined,
): AppendWorkerSessionEventInput["state"] {
  if (value === undefined) return undefined;
  if (value === "active" || value === "closed" || value === "stale") {
    return value;
  }
  throw new Error('--state must be "active", "closed", or "stale"');
}

export async function updateTaskFromPayloadFileMain(
  argv: readonly string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  const values = parseWorkerArguments(argv);
  const input: UpdateTaskFromPayloadFileInput = {
    forwardedAgentId: values["--forwarded-agent"] ?? env.DATACORE_TARGET_AGENT,
    payloadFile: requireValue(values, "--payload-file"),
    runtimeToken: requireValue(values, "--runtime-token", env.WORKER_RUNTIME_TOKEN),
    runtimeUrl: requireValue(values, "--runtime-url", env.WORKER_RUNTIME_URL),
    taskId: requireValue(values, "--task-id", env.DATACORE_TASK_ID),
  };
  await updateTaskFromPayloadFile(input);
  return 0;
}

export async function recordReviewVerdictMain(
  argv: readonly string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  const values = parseWorkerArguments(argv);
  const input: RecordReviewVerdictInput = {
    content: requireValue(values, "--content"),
    forwardedAgentId: values["--forwarded-agent"] ?? env.DATACORE_TARGET_AGENT,
    project: requireValue(values, "--project", env.DATACORE_TASK_PROJECT),
    runtimeToken: requireValue(values, "--runtime-token", env.WORKER_RUNTIME_TOKEN),
    runtimeUrl: requireValue(values, "--runtime-url", env.WORKER_RUNTIME_URL),
    source: requireValue(values, "--source", env.DATACORE_WORKER_AGENT_ID),
    taskId: requireValue(values, "--task-id", env.DATACORE_TASK_ID),
    verdict: readReviewVerdict(requireValue(values, "--verdict")),
  };
  await recordReviewVerdict(input);
  return 0;
}

export async function appendWorkerSessionEventMain(
  argv: readonly string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  const values = parseWorkerArguments(argv);
  const input: AppendWorkerSessionEventInput = {
    closedAt: values["--closed-at"],
    content: requireValue(values, "--content"),
    externalSessionId: requireValue(values, "--external-session-id"),
    forwardedAgentId: values["--forwarded-agent"],
    lastUsedAt: requireValue(values, "--last-used-at"),
    openedAt: requireValue(values, "--opened-at"),
    project: requireValue(values, "--project", env.DATACORE_TASK_PROJECT),
    resumed: parseTrueBoolean(values["--resumed"]),
    resumeSupported:
      values["--resume-supported"] === undefined
        ? undefined
        : parseTrueBoolean(values["--resume-supported"]),
    runtimeToken: requireValue(values, "--runtime-token", env.WORKER_RUNTIME_TOKEN),
    runtimeUrl: requireValue(values, "--runtime-url", env.WORKER_RUNTIME_URL),
    source: requireValue(values, "--source", env.DATACORE_TARGET_AGENT),
    state: readSessionState(values["--state"]),
    taskId: requireValue(values, "--task-id", env.DATACORE_TASK_ID),
    tool: requireValue(values, "--tool", env.DATACORE_WORKER_TOOL),
  };
  await appendWorkerSessionEvent(input);
  return 0;
}
