import { RuntimeClient, type RuntimeEventEnvelope, type RuntimeWorkerSession } from "../../runtime/client.js";
import { isRuntimeWorkerSessionState } from "@datacore/runtime-client/coordinator-contracts";
import { formatIsoTimestampSeconds } from "@datacore/workspace-tooling/time";

type WorkerSessionState = RuntimeWorkerSession["state"];

interface InspectOptions {
  readonly limit: number;
  readonly ownerAgent: string;
  readonly project: string;
  readonly raw: boolean;
  readonly runtimeToken: string;
  readonly runtimeUrl: string;
  readonly state?: WorkerSessionState;
  readonly tool: string;
}

interface SetStateOptions {
  readonly content?: string;
  readonly externalSessionId: string;
  readonly lastResumedAt?: string;
  readonly openedAt: string;
  readonly ownerAgent: string;
  readonly project: string;
  readonly resumeSupported: boolean;
  readonly runtimeToken: string;
  readonly runtimeUrl: string;
  readonly state: WorkerSessionState;
  readonly taskId: string;
  readonly tool: string;
}

interface WorkerSessionClient {
  appendEvent(input: {
    readonly content: string;
    readonly context: Record<string, unknown>;
    readonly project: string;
    readonly source: string;
    readonly type: "worker_session";
  }): Promise<RuntimeEventEnvelope>;
  listWorkerSessions(input: {
    readonly limit: number;
    readonly ownerAgent: string;
    readonly project: string;
    readonly state?: WorkerSessionState;
    readonly tool: string;
  }): Promise<readonly RuntimeWorkerSession[]>;
}

function readValue(argv: readonly string[], index: number, flag: string): string {
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`${flag} requires a value.`);
  }
  return value;
}

function requireValue(value: string | undefined, label: string): string {
  if (!value) {
    throw new Error(`${label} is required.`);
  }
  return value;
}

function readState(value: string): WorkerSessionState {
  if (!isRuntimeWorkerSessionState(value)) {
    throw new Error(`Invalid state: ${value}`);
  }
  return value;
}

function requireState(value: WorkerSessionState | undefined): WorkerSessionState {
  if (!value) {
    throw new Error("--state is required.");
  }
  return value;
}

function readBoolean(value: string): boolean {
  if (value === "true") {
    return true;
  }
  if (value === "false") {
    return false;
  }
  throw new Error(`Expected boolean value true or false, got: ${value}`);
}

function defaultRuntimeToken(env: NodeJS.ProcessEnv): string | undefined {
  return env.DATACORE_RUNTIME_BEARER_TOKEN;
}

export function parseInspectOptions(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): InspectOptions {
  let runtimeUrl = env.DATACORE_RUNTIME_URL;
  let runtimeToken = defaultRuntimeToken(env);
  let project = "";
  let ownerAgent = "";
  let tool = "";
  let limit = 1;
  let state: WorkerSessionState | undefined;
  let raw = false;

  for (let index = 0; index < argv.length;) {
    const arg = argv[index];
    switch (arg) {
      case "--runtime-url":
        runtimeUrl = readValue(argv, index, arg);
        index += 2;
        break;
      case "--runtime-token":
        runtimeToken = readValue(argv, index, arg);
        index += 2;
        break;
      case "--project":
        project = readValue(argv, index, arg);
        index += 2;
        break;
      case "--owner-agent":
        ownerAgent = readValue(argv, index, arg);
        index += 2;
        break;
      case "--tool":
        tool = readValue(argv, index, arg);
        index += 2;
        break;
      case "--limit":
        limit = Number.parseInt(readValue(argv, index, arg), 10);
        if (!Number.isInteger(limit) || limit < 1) {
          throw new Error("--limit must be a positive integer.");
        }
        index += 2;
        break;
      case "--state":
        state = readState(readValue(argv, index, arg));
        index += 2;
        break;
      case "--raw":
        raw = true;
        index += 1;
        break;
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }

  return {
    limit,
    ownerAgent: requireValue(ownerAgent, "--owner-agent"),
    project: requireValue(project, "--project"),
    raw,
    runtimeToken: requireValue(runtimeToken, "--runtime-token or DATACORE_RUNTIME_BEARER_TOKEN"),
    runtimeUrl: requireValue(runtimeUrl, "--runtime-url or DATACORE_RUNTIME_URL"),
    ...(state ? { state } : {}),
    tool: requireValue(tool, "--tool"),
  };
}

export function parseSetStateOptions(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
): SetStateOptions {
  let runtimeUrl = env.DATACORE_RUNTIME_URL;
  let runtimeToken = defaultRuntimeToken(env);
  let project = "";
  let ownerAgent = "";
  let tool = "";
  let externalSessionId = "";
  let openedAt = "";
  let taskId = "";
  let state: WorkerSessionState | undefined;
  let resumeSupported = true;
  let content: string | undefined;
  let lastResumedAt: string | undefined;

  for (let index = 0; index < argv.length;) {
    const arg = argv[index];
    switch (arg) {
      case "--runtime-url":
        runtimeUrl = readValue(argv, index, arg);
        index += 2;
        break;
      case "--runtime-token":
        runtimeToken = readValue(argv, index, arg);
        index += 2;
        break;
      case "--project":
        project = readValue(argv, index, arg);
        index += 2;
        break;
      case "--owner-agent":
        ownerAgent = readValue(argv, index, arg);
        index += 2;
        break;
      case "--tool":
        tool = readValue(argv, index, arg);
        index += 2;
        break;
      case "--external-session-id":
        externalSessionId = readValue(argv, index, arg);
        index += 2;
        break;
      case "--opened-at":
        openedAt = readValue(argv, index, arg);
        index += 2;
        break;
      case "--task-id":
        taskId = readValue(argv, index, arg);
        index += 2;
        break;
      case "--state":
        state = readState(readValue(argv, index, arg));
        index += 2;
        break;
      case "--resume-supported":
        resumeSupported = readBoolean(readValue(argv, index, arg));
        index += 2;
        break;
      case "--last-resumed-at":
        lastResumedAt = readValue(argv, index, arg);
        index += 2;
        break;
      case "--content":
        content = readValue(argv, index, arg);
        index += 2;
        break;
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }

  return {
    ...(content ? { content } : {}),
    externalSessionId: requireValue(externalSessionId, "--external-session-id"),
    ...(lastResumedAt ? { lastResumedAt } : {}),
    openedAt: requireValue(openedAt, "--opened-at"),
    ownerAgent: requireValue(ownerAgent, "--owner-agent"),
    project: requireValue(project, "--project"),
    resumeSupported,
    runtimeToken: requireValue(runtimeToken, "--runtime-token or DATACORE_RUNTIME_BEARER_TOKEN"),
    runtimeUrl: requireValue(runtimeUrl, "--runtime-url or DATACORE_RUNTIME_URL"),
    state: requireState(state),
    taskId: requireValue(taskId, "--task-id"),
    tool: requireValue(tool, "--tool"),
  };
}

function rawSession(session: RuntimeWorkerSession): Record<string, unknown> {
  return {
    closed_at: session.closedAt ?? null,
    event_id: session.eventId,
    external_session_id: session.externalSessionId,
    last_resumed_at: session.lastResumedAt ?? null,
    last_used_at: session.lastUsedAt,
    opened_at: session.openedAt,
    owner_agent: session.ownerAgent,
    project: session.project,
    resume_supported: session.resumeSupported,
    state: session.state,
    task_id: session.taskId ?? null,
    tool: session.tool,
    updated_at: session.updatedAt,
  };
}

export function formatWorkerSessionSummary(
  project: string,
  sessions: readonly RuntimeWorkerSession[],
): string {
  const lines = [
    `project: ${project}`,
    `count: ${sessions.length}`,
  ];
  const [session] = sessions;
  if (!session) {
    return [...lines, "latest_session: none"].join("\n");
  }

  lines.push("latest_session:");
  for (const [key, value] of [
    ["owner_agent", session.ownerAgent],
    ["tool", session.tool],
    ["state", session.state],
    ["external_session_id", session.externalSessionId],
    ["opened_at", session.openedAt],
    ["last_used_at", session.lastUsedAt],
    ["last_resumed_at", session.lastResumedAt],
    ["closed_at", session.closedAt],
    ["task_id", session.taskId],
    ["event_id", session.eventId],
  ] as const) {
    if (value !== undefined) {
      lines.push(`  ${key}: ${value}`);
    }
  }
  return lines.join("\n");
}

export async function inspectWorkerSessions(
  options: InspectOptions,
  client: WorkerSessionClient,
): Promise<string> {
  const sessions = await client.listWorkerSessions({
    limit: options.limit,
    ownerAgent: options.ownerAgent,
    project: options.project,
    ...(options.state ? { state: options.state } : {}),
    tool: options.tool,
  });

  if (options.raw) {
    return JSON.stringify({
      count: sessions.length,
      project: options.project,
      sessions: sessions.map(rawSession),
    });
  }
  return formatWorkerSessionSummary(options.project, sessions);
}

function defaultContent(options: SetStateOptions): string {
  switch (options.state) {
    case "active":
      return `Operator refreshed ${options.tool} session ${options.externalSessionId}.`;
    case "stale":
      return `Operator marked ${options.tool} session ${options.externalSessionId} stale.`;
    case "closed":
      return `Operator closed ${options.tool} session ${options.externalSessionId}.`;
  }
}

export async function setWorkerSessionState(
  options: SetStateOptions,
  client: WorkerSessionClient,
  now: Date = new Date(),
): Promise<RuntimeEventEnvelope> {
  const timestamp = formatIsoTimestampSeconds(now);
  const context: Record<string, unknown> = {
    external_session_id: options.externalSessionId,
    last_used_at: timestamp,
    opened_at: options.openedAt,
    resume_supported: options.resumeSupported,
    state: options.state,
    task_id: options.taskId,
    tool: options.tool,
  };

  if (options.lastResumedAt) {
    context.last_resumed_at = options.lastResumedAt;
  }
  if (options.state === "closed") {
    context.closed_at = timestamp;
  }

  return client.appendEvent({
    content: options.content ?? defaultContent(options),
    context,
    project: options.project,
    source: options.ownerAgent,
    type: "worker_session",
  });
}

export function createWorkerSessionClient(runtimeUrl: string, runtimeToken: string): WorkerSessionClient {
  return new RuntimeClient({
    bearerToken: runtimeToken,
    taskScanLimit: 1,
    url: runtimeUrl,
  });
}
