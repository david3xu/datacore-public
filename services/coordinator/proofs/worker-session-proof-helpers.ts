import {
  allocateLoopbackPort,
  LOCAL_LOOPBACK_HOST,
} from "@datacore/workspace-tooling/loopback";
import {
  parseOptionMap as parseOptions,
  requireOption,
  requireValue as readValue,
} from "@datacore/workspace-tooling/cli-args";
import {
  asJsonObject,
  isJsonObject,
  type JsonObject,
} from "@datacore/runtime-contracts/json";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { formatIsoTimestampSeconds } from "@datacore/workspace-tooling/time";
import {
  RuntimeClient,
  type AppendEventInput,
  type ListEventsInput,
  type ListTasksInput,
  type ListWorkerSessionsInput,
  type RuntimeEventEnvelope,
  type RuntimeTask,
  type RuntimeWorkerSession,
  type StartTaskInput,
} from "../src/runtime/client.ts";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

interface RuntimeProofClient {
  appendEvent(input: AppendEventInput): Promise<RuntimeEventEnvelope>;
  listEvents(input: ListEventsInput): Promise<readonly RuntimeEventEnvelope[]>;
  listTasks(input: ListTasksInput): Promise<readonly RuntimeTask[]>;
  listWorkerSessions(input: ListWorkerSessionsInput): Promise<readonly RuntimeWorkerSession[]>;
  startTask(input: StartTaskInput): Promise<RuntimeEventEnvelope>;
}

export interface WaitForRuntimeMatchOptions {
  readonly attempts: number;
  readonly authHeader: string;
  readonly intervalMs: number;
  readonly label: string;
  readonly matches: (payload: JsonObject) => boolean;
  readonly url: string;
}

export interface WaitForRuntimeMatchDependencies {
  readonly readRuntimeJson?: (url: string, authHeader: string) => Promise<JsonObject>;
  readonly sleep?: (ms: number) => Promise<void>;
}

function parseHeader(header: string): [string, string] {
  const separator = header.indexOf(":");
  if (separator <= 0) throw new Error(`Expected HTTP header in "Name: value" form: ${header}`);
  return [header.slice(0, separator), header.slice(separator + 1).trim()];
}

function objectArray(value: unknown): JsonObject[] {
  return Array.isArray(value) ? value.filter(isJsonObject) : [];
}

function stringValue(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(`${label} is required`);
  return value;
}

function readJson(text: string): JsonObject {
  return asJsonObject(JSON.parse(text));
}

function eventContext(event: JsonObject): JsonObject {
  return asJsonObject(event.context ?? {});
}

function findEventByTask(events: readonly JsonObject[], taskId: string): JsonObject {
  const event = events.find((candidate) => {
    const context = eventContext(candidate);
    return context.task_id === taskId || context.work_id === taskId;
  });
  if (!event) throw new Error(`Missing event for ${taskId}`);
  return event;
}

function findWorkerSessionEvent(events: readonly JsonObject[], taskId: string): JsonObject {
  const event = events.find((candidate) => {
    const context = eventContext(candidate);
    return candidate.type === "worker_session" && context.task_id === taskId;
  });
  if (!event) throw new Error(`Missing worker_session for ${taskId}`);
  return event;
}

function firstSession(payload: JsonObject, label: string): JsonObject {
  const [session] = objectArray(payload.sessions);
  if (!session) throw new Error(label);
  return session;
}

function assertEqual(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) throw new Error(message);
}

function assertPresent(value: unknown, message: string): void {
  if (value === undefined || value === null || value === "") throw new Error(message);
}

function shellQuote(value: string): string {
  if (value.length === 0) return "''";
  return `'${value.replaceAll("'", "'\"'\"'")}'`;
}

function parseBearerToken(authHeader: string): string {
  const [name, value] = parseHeader(authHeader);
  if (name.toLowerCase() !== "authorization" || !value.startsWith("Bearer ")) {
    throw new Error("Expected Authorization: Bearer <token> header");
  }
  return value.slice("Bearer ".length);
}

function numberParam(params: URLSearchParams, key: string): number | undefined {
  const value = params.get(key);
  if (value === null) return undefined;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed < 1) throw new Error(`${key} must be a positive integer`);
  return parsed;
}

function workerSessionStateParam(params: URLSearchParams): RuntimeWorkerSession["state"] | undefined {
  const value = params.get("state");
  if (value === null) return undefined;
  if (value === "active" || value === "closed" || value === "stale") return value;
  throw new Error("state must be active, closed, or stale");
}

export async function replaceEnvValue(path: string, key: string, value: string): Promise<void> {
  const text = await readFile(path, "utf8");
  const prefix = `${key}=`;
  const lines = text.split(/\r?\n/u);
  if (lines.at(-1) === "") lines.pop();
  const existing = lines.findIndex((line) => line.startsWith(prefix));
  if (existing >= 0) {
    lines[existing] = `${key}=${value}`;
  } else {
    lines.push(`${key}=${value}`);
  }
  await writeFile(path, `${lines.join("\n")}\n`, "utf8");
}

export function printJsonField(payload: JsonObject, field: string): string {
  return stringValue(payload[field], field);
}

export function artifactEnv(payload: JsonObject): string {
  const mapping: Record<string, string> = {
    latest_opened_at: "LATEST_OPENED_AT",
    latest_thread_id: "LATEST_THREAD_ID",
    project: "PROJECT",
    runtime_admin_token: "RUNTIME_ADMIN_TOKEN",
    runtime_http_port: "RUNTIME_HTTP_PORT",
    task3: "TASK3",
  };
  return Object.entries(mapping)
    .map(([field, envKey]) => `${envKey}=${shellQuote(String(payload[field] ?? ""))}`)
    .join("\n");
}

function createRuntimeClient(url: string, authHeader: string): RuntimeProofClient {
  const parsed = new URL(url);
  return new RuntimeClient({
    bearerToken: parseBearerToken(authHeader),
    taskScanLimit: 1,
    url: `${parsed.protocol}//${parsed.host}`,
  });
}

function rawEvent(event: RuntimeEventEnvelope): JsonObject {
  return {
    content: event.content,
    ...(event.context ? { context: event.context } : {}),
    event_id: event.eventId,
    project: event.project,
    source: event.source,
    timestamp: event.timestamp,
    type: event.type,
  };
}

function rawWorkerSession(session: RuntimeWorkerSession): JsonObject {
  return {
    ...(session.closedAt ? { closed_at: session.closedAt } : {}),
    event_id: session.eventId,
    external_session_id: session.externalSessionId,
    ...(session.lastResumedAt ? { last_resumed_at: session.lastResumedAt } : {}),
    last_used_at: session.lastUsedAt,
    opened_at: session.openedAt,
    owner_agent: session.ownerAgent,
    project: session.project,
    resume_supported: session.resumeSupported,
    state: session.state,
    task_id: session.taskId,
    tool: session.tool,
    updated_at: session.updatedAt,
  };
}

export async function readRuntimeProofJson(url: string, authHeader: string): Promise<JsonObject> {
  const parsed = new URL(url);
  const params = parsed.searchParams;
  const client = createRuntimeClient(url, authHeader);

  if (parsed.pathname.endsWith("/tasks")) {
    const tasks = await client.listTasks({
      ...(params.has("limit") ? { limit: numberParam(params, "limit") } : {}),
      ...(params.has("project") ? { project: params.get("project") ?? undefined } : {}),
      ...(params.has("status") ? { status: params.get("status") ?? undefined } : {}),
      ...(params.has("task_id") ? { taskId: params.get("task_id") ?? undefined } : {}),
      ...(params.has("task_type") ? { taskType: params.get("task_type") ?? undefined } : {}),
    });
    return { tasks };
  }

  if (parsed.pathname.endsWith("/events")) {
    const events = await client.listEvents({
      ...(params.has("limit") ? { limit: numberParam(params, "limit") } : {}),
      ...(params.has("project") ? { project: params.get("project") ?? undefined } : {}),
      ...(params.has("source") ? { source: params.get("source") ?? undefined } : {}),
      ...(params.has("type") ? { type: params.get("type") ?? undefined } : {}),
    });
    return { events: events.map(rawEvent) };
  }

  if (parsed.pathname.endsWith("/worker-sessions")) {
    const sessions = await client.listWorkerSessions({
      ...(params.has("limit") ? { limit: numberParam(params, "limit") } : {}),
      ...(params.has("owner_agent") ? { ownerAgent: params.get("owner_agent") ?? undefined } : {}),
      ...(params.has("project") ? { project: params.get("project") ?? undefined } : {}),
      ...(params.has("state") ? { state: workerSessionStateParam(params) } : {}),
      ...(params.has("tool") ? { tool: params.get("tool") ?? undefined } : {}),
    });
    return { count: sessions.length, sessions: sessions.map(rawWorkerSession) };
  }

  throw new Error(`Unsupported Runtime proof polling URL: ${url}`);
}

export async function createSessionProofTask(options: {
  readonly assignedTo: string;
  readonly authHeader: string;
  readonly project: string;
  readonly runtimeUrl: string;
  readonly summary: string;
  readonly taskId: string;
  readonly taskType: string;
}, client: RuntimeProofClient = createRuntimeClient(options.runtimeUrl, options.authHeader)): Promise<void> {
  await client.startTask({
    assignedTo: options.assignedTo,
    project: options.project,
    source: "bootstrap",
    summary: options.summary,
    taskId: options.taskId,
    taskType: options.taskType,
  });
}

export async function writeWorkerBundleRegistryFiles(directory: string, agentId: string): Promise<void> {
  await mkdir(directory, { recursive: true });
  await writeFile(
    `${directory}/worker-registry.json`,
    `${JSON.stringify({
      workers: [{
        agent_id: agentId,
        cli: agentId,
        model_alias: "worker-bundle-proof",
        phases: [],
      }],
    })}\n`,
    "utf8",
  );
  await writeFile(
    `${directory}/worker-presence.json`,
    `${JSON.stringify({
      contract: "launcher_session_best_effort_v1",
      workers: [],
    })}\n`,
    "utf8",
  );
}

export async function appendStaleWorkerSessionEvent(options: {
  readonly authHeader: string;
  readonly openedAt: string;
  readonly project: string;
  readonly runtimeUrl: string;
  readonly taskId: string;
  readonly threadId: string;
  readonly tool: string;
}, client: RuntimeProofClient = createRuntimeClient(options.runtimeUrl, options.authHeader), now = new Date()): Promise<void> {
  await client.appendEvent({
    content: `Marked ${options.tool} session ${options.threadId} stale before fallback proof.`,
    context: {
      external_session_id: options.threadId,
      last_used_at: formatIsoTimestampSeconds(now),
      opened_at: options.openedAt,
      resume_supported: true,
      state: "stale",
      task_id: options.taskId,
      tool: options.tool,
    },
    project: options.project,
    source: options.tool,
    type: "worker_session",
  });
}

export function taskIsCompleted(payload: JsonObject, taskId: string): boolean {
  const [task] = objectArray(payload.tasks);
  return task?.task_id === taskId && task.status === "completed";
}

export function assertCompletedTask(payload: JsonObject, taskId: string): void {
  const [task] = objectArray(payload.tasks);
  if (!task) throw new Error("Expected quickstart task to exist.");
  assertEqual(task.task_id, taskId, "Quickstart task lookup returned the wrong task.");
  assertEqual(task.status, "completed", `Expected task status completed, got ${String(task.status)}.`);
}

export function hasEventForTask(payload: JsonObject, eventType: string, taskId: string): boolean {
  return objectArray(payload.events).some((event) => {
    if (event.type !== eventType) return false;
    const context = asJsonObject(event.context ?? {});
    return context.task_id === taskId || context.work_id === taskId;
  });
}

export function assertRequiredTaskEvents(payload: JsonObject, taskId: string, eventTypes: readonly string[]): void {
  const missing = eventTypes.filter((eventType) => !hasEventForTask(payload, eventType, taskId));
  if (missing.length > 0) throw new Error(`Missing quickstart events: ${missing.join(", ")}`);
}

export function assertWorkerBundleTask(payload: JsonObject, taskId: string, project: string, assignedTo: string): void {
  const [task] = objectArray(payload.tasks);
  if (!task) throw new Error("Expected worker-bundle proof task to exist.");
  assertEqual(task.task_id, taskId, "worker-bundle proof lookup returned the wrong task.");
  assertEqual(task.project, project, `Expected project ${project}, got ${String(task.project)}.`);
  assertEqual(task.assigned_to, assignedTo, `Expected assigned_to ${assignedTo}, got ${String(task.assigned_to)}.`);
}

export function assertWorkerBundleDispatch(payload: JsonObject, taskId: string, expected: {
  readonly coordinatorAgentId: string;
  readonly executorId: string;
  readonly targetAgent: string;
}): void {
  const events = objectArray(payload.events);
  const findEvent = (eventType: string): JsonObject => {
    const event = events.find((candidate) => {
      const context = eventContext(candidate);
      return candidate.type === eventType && (context.task_id === taskId || context.work_id === taskId);
    });
    if (!event) throw new Error(`Missing event ${eventType} for ${taskId}`);
    return event;
  };

  const claimed = findEvent("coordination_claimed");
  const dispatched = findEvent("coordination_dispatched");
  const dispatchContext = eventContext(dispatched);
  assertEqual(dispatchContext.executor_id, expected.executorId, `Expected executor_id ${expected.executorId}, got ${String(dispatchContext.executor_id)}.`);
  assertEqual(dispatchContext.target_agent, expected.targetAgent, `Expected target_agent ${expected.targetAgent}, got ${String(dispatchContext.target_agent)}.`);

  const claimContext = eventContext(claimed);
  assertEqual(claimed.source, expected.coordinatorAgentId, `Expected claim source ${expected.coordinatorAgentId}, got ${String(claimed.source)}.`);
  if (claimContext.authenticated_agent_id !== undefined && claimContext.authenticated_agent_id !== expected.coordinatorAgentId) {
    throw new Error("Claim event auth context did not record the expected coordinator claimant.");
  }
}

export interface ContinuityStartSummary {
  readonly firstOpenedAt: string;
  readonly firstSessionEventId: string;
  readonly firstThreadId: string;
}

export function summarizeContinuityStart(
  payload: JsonObject,
  task1: string,
  task2: string,
): ContinuityStartSummary {
  const events = objectArray(payload.events);
  const first = findWorkerSessionEvent(events, task1);
  const firstContext = eventContext(first);
  assertEqual(firstContext.state, "active", "First task worker session was expected to be active.");
  const firstThreadId = stringValue(firstContext.external_session_id, "first external_session_id");

  const second = findWorkerSessionEvent(events, task2);
  const secondContext = eventContext(second);
  assertEqual(secondContext.external_session_id, firstThreadId, "Second task resumed the wrong external session id.");
  assertPresent(secondContext.last_resumed_at, "Expected second task to set last_resumed_at.");

  return {
    firstOpenedAt: stringValue(firstContext.opened_at, "first opened_at"),
    firstSessionEventId: stringValue(first.event_id, "first worker_session event_id"),
    firstThreadId,
  };
}

export function assertContinuityDispatch(
  payload: JsonObject,
  task1: string,
  task2: string,
  threadId: string,
  eventId: string,
  workerTool: string = "codex",
): void {
  const events = objectArray(payload.events);
  const firstContext = eventContext(findEventByTask(events, task1));
  assertEqual(firstContext.session_dispatch_mode, "new_session", "First task was expected to dispatch as new_session.");
  assertEqual(firstContext.session_fallback_reason, "missing_session", "First task was expected to record missing_session fallback.");
  assertEqual(firstContext.worker_tool, workerTool, `First task worker_tool was not ${workerTool}.`);

  const secondContext = eventContext(findEventByTask(events, task2));
  assertEqual(secondContext.session_dispatch_mode, "resumed", "Second task was expected to dispatch as resumed.");
  assertEqual(secondContext.external_session_id, threadId, "Second task resumed the wrong external session id.");
  assertEqual(secondContext.worker_session_event_id, eventId, "Second task did not cite the first worker_session event.");
  assertEqual(secondContext.worker_tool, workerTool, `Second task worker_tool was not ${workerTool}.`);
}

export function assertResumedLatestSession(payload: JsonObject, threadId: string): void {
  const sessions = objectArray(payload.sessions);
  if (sessions.length !== 1) throw new Error("Expected exactly one latest worker session after second task.");
  const [session] = sessions;
  assertEqual(session.external_session_id, threadId, "Expected resumed worker session to keep the same thread id.");
  assertPresent(session.last_resumed_at, "Expected resumed worker session to set last_resumed_at.");
}

export interface FinalProofSummary {
  readonly latestOpenedAt: string;
  readonly latestThreadId: string;
}

export function assertFinalFallbackState(
  eventsPayload: JsonObject,
  sessionsPayload: JsonObject,
  task3: string,
  firstThreadId: string,
  workerTool: string = "codex",
): FinalProofSummary {
  const thirdContext = eventContext(findEventByTask(objectArray(eventsPayload.events), task3));
  assertEqual(thirdContext.session_dispatch_mode, "new_session", "Third task was expected to fall back to new_session.");
  assertEqual(thirdContext.session_fallback_reason, "stale_session", "Third task was expected to record stale_session fallback.");
  assertEqual(thirdContext.worker_tool, workerTool, `Third task worker_tool was not ${workerTool}.`);

  const sessions = objectArray(sessionsPayload.sessions);
  if (sessions.length !== 1) throw new Error("Expected exactly one latest worker session at proof end.");
  const [session] = sessions;
  if (session.external_session_id === firstThreadId) throw new Error("Expected stale-session fallback to create a new worker thread id.");
  assertEqual(session.state, "active", "Expected the latest worker session to be active.");

  return {
    latestOpenedAt: stringValue(session.opened_at, "latest opened_at"),
    latestThreadId: stringValue(session.external_session_id, "latest external_session_id"),
  };
}

export function assertLatestSessionState(payload: JsonObject, threadId: string, state: string, label: string): void {
  const session = firstSession(payload, `Expected one latest session ${label}.`);
  assertEqual(session.external_session_id, threadId, `Latest session ${label} did not match the expected session id.`);
  assertEqual(session.state, state, `Latest session ${label} was expected to be ${state}.`);
}

export function assertOpsRecovery(
  eventsPayload: JsonObject,
  sessionsPayload: JsonObject,
  taskId: string,
  staleThreadId: string,
): void {
  const session = firstSession(sessionsPayload, `Expected a recovered session after ${taskId}.`);
  assertEqual(session.state, "active", "Recovered latest session is not active.");
  if (session.external_session_id === staleThreadId) throw new Error(`Expected ${taskId} recovery to mint a new session id.`);

  const context = eventContext(findEventByTask(objectArray(eventsPayload.events), taskId));
  assertEqual(context.session_dispatch_mode, "new_session", `${taskId} recovery should dispatch as new_session.`);
  assertEqual(context.session_fallback_reason, "stale_session", `${taskId} recovery should record stale_session fallback.`);
}

export async function writeContinuityArtifact(options: {
  readonly artifactPath: string;
  readonly workerToken: string;
  readonly coordinatorHttpPort: string;
  readonly firstOpenedAt: string;
  readonly firstSessionEventId: string;
  readonly firstThreadId: string;
  readonly latestOpenedAt: string;
  readonly latestThreadId: string;
  readonly project: string;
  readonly runtimeAdminToken: string;
  readonly runtimeHttpPort: string;
  readonly task1: string;
  readonly task2: string;
  readonly task3: string;
}): Promise<void> {
  await mkdir(dirname(options.artifactPath), { recursive: true });
  await writeFile(options.artifactPath, `${JSON.stringify({
    coordinator_http_port: options.coordinatorHttpPort,
    coordinator_url: `http://${LOCAL_LOOPBACK_HOST}:${options.coordinatorHttpPort}`,
    first_opened_at: options.firstOpenedAt,
    first_session_event_id: options.firstSessionEventId,
    first_thread_id: options.firstThreadId,
    latest_opened_at: options.latestOpenedAt,
    latest_thread_id: options.latestThreadId,
    project: options.project,
    runtime_admin_token: options.runtimeAdminToken,
    runtime_http_port: options.runtimeHttpPort,
    runtime_url: `http://${LOCAL_LOOPBACK_HOST}:${options.runtimeHttpPort}`,
    task1: options.task1,
    task2: options.task2,
    task3: options.task3,
    worker_token: options.workerToken,
  }, null, 2)}\n`, "utf8");
}

export async function waitForRuntimeMatch(
  options: WaitForRuntimeMatchOptions,
  dependencies: WaitForRuntimeMatchDependencies = {},
): Promise<string> {
  const readRuntimeJson = dependencies.readRuntimeJson ?? readRuntimeProofJson;
  const sleep = dependencies.sleep ?? ((ms) => Bun.sleep(ms));

  for (let attempt = 0; attempt < options.attempts; attempt += 1) {
    try {
      const payload = await readRuntimeJson(options.url, options.authHeader);
      if (options.matches(payload)) return JSON.stringify(payload);
    } catch {
      // Proof polling tolerates transient Runtime unavailability until attempts are exhausted.
    }
    await sleep(options.intervalMs);
  }

  throw new Error(`Timed out waiting for ${options.label}`);
}

function printEnv(values: Record<string, string>): void {
  for (const [key, value] of Object.entries(values)) console.log(`${key}=${shellQuote(value)}`);
}

interface CommonWaitOptions {
  readonly attempts: number;
  readonly authHeader: string;
  readonly eventTypes?: readonly string[];
  readonly intervalMs: number;
  readonly taskId: string;
  readonly url: string;
}

function parseCommonWaitOptions(argv: readonly string[]): CommonWaitOptions {
  let attempts = 60;
  let authHeader = "";
  let eventTypes: readonly string[] | undefined;
  let intervalMs = 2_000;
  let taskId = "";
  let url = "";

  for (let index = 0; index < argv.length;) {
    const arg = argv[index];
    switch (arg) {
      case "--attempts":
        attempts = Number.parseInt(readValue(argv, index, arg), 10);
        index += 2;
        break;
      case "--auth-header":
        authHeader = readValue(argv, index, arg);
        index += 2;
        break;
      case "--event-types":
        eventTypes = readValue(argv, index, arg).split(",").filter((eventType) => eventType.length > 0);
        index += 2;
        break;
      case "--interval-ms":
        intervalMs = Number.parseInt(readValue(argv, index, arg), 10);
        index += 2;
        break;
      case "--task-id":
        taskId = readValue(argv, index, arg);
        index += 2;
        break;
      case "--url":
        url = readValue(argv, index, arg);
        index += 2;
        break;
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (!Number.isInteger(attempts) || attempts < 1) throw new Error("--attempts must be a positive integer");
  if (!Number.isInteger(intervalMs) || intervalMs < 0) throw new Error("--interval-ms must be a non-negative integer");
  if (!authHeader) throw new Error("--auth-header is required");
  if (!taskId) throw new Error("--task-id is required");
  if (!url) throw new Error("--url is required");

  return { attempts, authHeader, ...(eventTypes ? { eventTypes } : {}), intervalMs, taskId, url };
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const [command, ...rest] = argv;
  try {
    if (command === "wait-task-completed") {
      const options = parseCommonWaitOptions(rest);
      const payload = await waitForRuntimeMatch({
        ...options,
        label: `completed task ${options.taskId}`,
        matches: (json) => taskIsCompleted(json, options.taskId),
      });
      console.log(payload);
      return 0;
    }
    if (command === "wait-worker-session-event") {
      const options = parseCommonWaitOptions(rest);
      const payload = await waitForRuntimeMatch({
        ...options,
        label: `worker_session on ${options.taskId}`,
        matches: (json) => hasEventForTask(json, "worker_session", options.taskId),
      });
      console.log(payload);
      return 0;
    }
    if (command === "wait-required-task-events") {
      const options = parseCommonWaitOptions(rest);
      const eventTypes = options.eventTypes;
      if (!eventTypes || eventTypes.length === 0) throw new Error("--event-types is required");
      const payload = await waitForRuntimeMatch({
        ...options,
        label: `required task events on ${options.taskId}`,
        matches: (json) => eventTypes.every((eventType) => hasEventForTask(json, eventType, options.taskId)),
      });
      console.log(payload);
      return 0;
    }
    if (command === "runtime-get-json") {
      const options = parseOptions(rest);
      console.log(await readRuntimeProofJson(
        requireOption(options, "--url"),
        requireOption(options, "--auth-header"),
      ).then((payload) => JSON.stringify(payload)));
      return 0;
    }
    if (command === "create-session-proof-task") {
      const options = parseOptions(rest);
      await createSessionProofTask({
        assignedTo: requireOption(options, "--assigned-to"),
        authHeader: requireOption(options, "--auth-header"),
        project: requireOption(options, "--project"),
        runtimeUrl: requireOption(options, "--runtime-url"),
        summary: requireOption(options, "--summary"),
        taskId: requireOption(options, "--task-id"),
        taskType: requireOption(options, "--task-type"),
      });
      return 0;
    }
    if (command === "write-worker-bundle-registry") {
      const options = parseOptions(rest);
      await writeWorkerBundleRegistryFiles(requireOption(options, "--dir"), requireOption(options, "--agent-id"));
      return 0;
    }
    if (command === "append-stale-worker-session") {
      const options = parseOptions(rest);
      await appendStaleWorkerSessionEvent({
        authHeader: requireOption(options, "--auth-header"),
        openedAt: requireOption(options, "--opened-at"),
        project: requireOption(options, "--project"),
        runtimeUrl: requireOption(options, "--runtime-url"),
        taskId: requireOption(options, "--task-id"),
        threadId: requireOption(options, "--thread-id"),
        tool: requireOption(options, "--tool"),
      });
      return 0;
    }
    if (command === "free-port") {
      console.log(await allocateLoopbackPort("Failed to allocate a TCP port"));
      return 0;
    }
    if (command === "replace-env-value") {
      const options = parseOptions(rest);
      await replaceEnvValue(
        requireOption(options, "--path"),
        requireOption(options, "--key"),
        requireOption(options, "--value"),
      );
      return 0;
    }
    if (command === "json-field") {
      const options = parseOptions(rest);
      const payload = readJson(await Bun.stdin.text());
      console.log(printJsonField(payload, requireOption(options, "--field")));
      return 0;
    }
    if (command === "assert-task-completed") {
      const options = parseOptions(rest);
      assertCompletedTask(readJson(await Bun.stdin.text()), requireOption(options, "--task-id"));
      return 0;
    }
    if (command === "assert-required-task-events") {
      const options = parseOptions(rest);
      assertRequiredTaskEvents(
        readJson(await Bun.stdin.text()),
        requireOption(options, "--task-id"),
        requireOption(options, "--event-types").split(",").filter((eventType) => eventType.length > 0),
      );
      return 0;
    }
    if (command === "assert-worker-bundle-task") {
      const options = parseOptions(rest);
      assertWorkerBundleTask(
        readJson(await Bun.stdin.text()),
        requireOption(options, "--task-id"),
        requireOption(options, "--project"),
        requireOption(options, "--assigned-to"),
      );
      return 0;
    }
    if (command === "assert-worker-bundle-dispatch") {
      const options = parseOptions(rest);
      assertWorkerBundleDispatch(readJson(await Bun.stdin.text()), requireOption(options, "--task-id"), {
        coordinatorAgentId: requireOption(options, "--coordinator-agent-id"),
        executorId: requireOption(options, "--executor-id"),
        targetAgent: requireOption(options, "--target-agent"),
      });
      return 0;
    }
    if (command === "artifact-env") {
      const options = parseOptions(rest);
      console.log(artifactEnv(readJson(await readFile(requireOption(options, "--path"), "utf8"))));
      return 0;
    }
    if (command === "artifact-field") {
      const options = parseOptions(rest);
      console.log(printJsonField(
        readJson(await readFile(requireOption(options, "--path"), "utf8")),
        requireOption(options, "--field"),
      ));
      return 0;
    }
    if (command === "continuity-start-env") {
      const options = parseOptions(rest);
      const summary = summarizeContinuityStart(
        readJson(requireOption(options, "--events-json")),
        requireOption(options, "--task1"),
        requireOption(options, "--task2"),
      );
      printEnv({
        FIRST_OPENED_AT: summary.firstOpenedAt,
        FIRST_SESSION_EVENT_ID: summary.firstSessionEventId,
        FIRST_THREAD_ID: summary.firstThreadId,
      });
      return 0;
    }
    if (command === "assert-continuity-dispatch") {
      const options = parseOptions(rest);
      assertContinuityDispatch(
        readJson(requireOption(options, "--events-json")),
        requireOption(options, "--task1"),
        requireOption(options, "--task2"),
        requireOption(options, "--thread-id"),
        requireOption(options, "--event-id"),
        options.get("--worker-tool") ?? "codex",
      );
      return 0;
    }
    if (command === "assert-resumed-latest-session") {
      const options = parseOptions(rest);
      assertResumedLatestSession(
        readJson(requireOption(options, "--sessions-json")),
        requireOption(options, "--thread-id"),
      );
      return 0;
    }
    if (command === "final-fallback-env") {
      const options = parseOptions(rest);
      const summary = assertFinalFallbackState(
        readJson(requireOption(options, "--events-json")),
        readJson(requireOption(options, "--sessions-json")),
        requireOption(options, "--task-id"),
        requireOption(options, "--first-thread-id"),
        options.get("--worker-tool") ?? "codex",
      );
      printEnv({
        LATEST_OPENED_AT: summary.latestOpenedAt,
        LATEST_THREAD_ID: summary.latestThreadId,
      });
      return 0;
    }
    if (command === "assert-latest-session-state") {
      const options = parseOptions(rest);
      assertLatestSessionState(
        readJson(await readFile(requireOption(options, "--path"), "utf8")),
        requireOption(options, "--thread-id"),
        requireOption(options, "--state"),
        options.get("--label") ?? "",
      );
      return 0;
    }
    if (command === "assert-ops-recovery") {
      const options = parseOptions(rest);
      assertOpsRecovery(
        readJson(requireOption(options, "--events-json")),
        readJson(await readFile(requireOption(options, "--sessions-path"), "utf8")),
        requireOption(options, "--task-id"),
        requireOption(options, "--stale-thread-id"),
      );
      return 0;
    }
    if (command === "write-continuity-artifact") {
      const options = parseOptions(rest);
      await writeContinuityArtifact({
        artifactPath: requireOption(options, "--artifact-path"),
        workerToken: requireOption(options, "--worker-token"),
        coordinatorHttpPort: requireOption(options, "--coordinator-http-port"),
        firstOpenedAt: requireOption(options, "--first-opened-at"),
        firstSessionEventId: requireOption(options, "--first-session-event-id"),
        firstThreadId: requireOption(options, "--first-thread-id"),
        latestOpenedAt: requireOption(options, "--latest-opened-at"),
        latestThreadId: requireOption(options, "--latest-thread-id"),
        project: requireOption(options, "--project"),
        runtimeAdminToken: requireOption(options, "--runtime-admin-token"),
        runtimeHttpPort: requireOption(options, "--runtime-http-port"),
        task1: requireOption(options, "--task1"),
        task2: requireOption(options, "--task2"),
        task3: requireOption(options, "--task3"),
      });
      return 0;
    }

    console.error("Usage: proof-helpers.ts <command> [--flag value]");
    return 2;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
