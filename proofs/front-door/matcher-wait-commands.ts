import { parseArgs, required } from "./common";
import { matchesGatewayUsageEvent, matchesNegativeEvents, matchesPositiveEvents, matchesTaskStatus } from "./predicates";
import { waitForRuntimeMatch } from "./runtime-wait";

function waitOptions(rest: readonly string[]): {
  readonly attempts: number;
  readonly authHeader: string;
  readonly intervalMs: number;
  readonly taskId: string;
  readonly url: string;
  readonly values: Record<string, string>;
} {
  const values = parseArgs(rest);
  const attempts = Number.parseInt(values.attempts ?? "45", 10);
  const intervalMs = Number.parseInt(values["interval-ms"] ?? "2000", 10);
  if (!Number.isInteger(attempts) || attempts < 1) throw new Error("--attempts must be a positive integer");
  if (!Number.isInteger(intervalMs) || intervalMs < 0) throw new Error("--interval-ms must be a non-negative integer");
  return {
    attempts,
    authHeader: required(values, "auth-header"),
    intervalMs,
    taskId: required(values, "task-id"),
    url: required(values, "url"),
    values,
  };
}

function printJson(payload: unknown): void {
  console.log(JSON.stringify(payload));
}

export async function handleWaitMatcherCommand(command: string | undefined, rest: readonly string[]): Promise<number | undefined> {
  if (command === "wait-task-status") {
    const options = waitOptions(rest);
    const status = required(options.values, "status");
    const phase = options.values.phase ?? "";
    printJson(await waitForRuntimeMatch({
      ...options,
      label: phase ? `task status ${status} and phase ${phase} for ${options.taskId}` : `task status ${status} for ${options.taskId}`,
      matches: (payload) => matchesTaskStatus(payload, options.taskId, status, phase),
    }));
    return 0;
  }
  if (command === "wait-positive-events") {
    const options = waitOptions(rest);
    printJson(await waitForRuntimeMatch({
      ...options,
      label: `positive front-door audit bundle for ${options.taskId}`,
      matches: (payload) => matchesPositiveEvents(payload, options.taskId),
    }));
    return 0;
  }
  if (command === "wait-negative-events") {
    const options = waitOptions(rest);
    printJson(await waitForRuntimeMatch({
      ...options,
      label: `negative front-door audit bundle for ${options.taskId}`,
      matches: (payload) => matchesNegativeEvents(payload, options.taskId),
    }));
    return 0;
  }
  if (command === "wait-gateway-usage-event") {
    const options = waitOptions(rest);
    const requestId = required(options.values, "request-id");
    const phase = required(options.values, "phase");
    printJson(await waitForRuntimeMatch({
      ...options,
      label: `gateway usage attribution for request ${requestId}`,
      matches: (payload) => matchesGatewayUsageEvent(payload, requestId, options.taskId, phase),
    }));
    return 0;
  }
  return undefined;
}
