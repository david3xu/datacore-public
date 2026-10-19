#!/usr/bin/env bun
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { composeArgs, mergeEnvFileOverOperatorEnv, runBootstrapPlatform } from "@datacore/operator-diagnostics/bootstrap-platform";
import { assertGatewaySuccess, assertPlatformEvents, completedTaskMatches, parseJsonObject, type JsonObject } from "./assertions";
import { updateEnvFile } from "./env";
import { allocatePorts as allocateProofPorts } from "./ports";
import { buildLocalHttpBaseUrl } from "@datacore/workspace-tooling/loopback";
import { parseShellEnvText } from "@datacore/workspace-tooling/env-file";
import { isTaskScopedWorkflowEventType } from "@datacore/runtime-contracts/event-schemas";

export interface CommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * "local" stands up a fresh docker-compose stack on this machine and
 * validates it -- byte-identical to the proof's original, only behavior.
 * "hosted" validates an already-running topology addressed by
 * DATACORE_RUNTIME_URL/DATACORE_COORDINATOR_URL/DATACORE_GATEWAY_URL; it
 * never writes the root .env and never runs docker compose. There is no
 * default: an operator must say which topology they mean, so "it passed"
 * is never ambiguous about what it passed against.
 */
export type FullPlatformProofTarget = "local" | "hosted";

export interface FullPlatformProofOptions {
  readonly rootDir: string;
  readonly env: NodeJS.ProcessEnv;
  readonly composeProjectName: string;
  readonly target: FullPlatformProofTarget;
}

export interface BootstrapRunOptions {
  readonly rootDir: string;
  readonly env: NodeJS.ProcessEnv;
}

export interface FullPlatformProofDependencies {
  readonly allocatePorts?: (count: number) => Promise<readonly number[]>;
  readonly bootstrap?: (options: BootstrapRunOptions) => Promise<number>;
  readonly commandExists?: (command: string) => boolean;
  readonly runCommand?: (cmd: readonly string[], options?: { cwd?: string; env?: NodeJS.ProcessEnv; ignoreFailure?: boolean }) => CommandResult;
  readonly requestJson?: (url: string, init?: RequestInit) => Promise<JsonObject>;
  readonly requestOk?: (url: string, init?: RequestInit) => Promise<void>;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly nowSeconds?: () => number;
  readonly stdout?: (message: string) => void;
  readonly stderr?: (message: string) => void;
}

function defaultRootDir(): string {
  return resolve(import.meta.dir, "../../..");
}

const FLAG_TARGET = "--target";
const TARGET_VAR = "DATACORE_PROOF_TARGET";

function resolveTarget(argv: readonly string[], env: NodeJS.ProcessEnv): FullPlatformProofTarget {
  const index = argv.indexOf(FLAG_TARGET);
  const flagValue = index === -1 ? undefined : argv[index + 1];
  if (index !== -1 && (!flagValue || flagValue.startsWith("--"))) {
    throw new Error(`${FLAG_TARGET} requires a value.`);
  }
  const value = flagValue ?? env[TARGET_VAR];
  if (value !== "local" && value !== "hosted") {
    const got = value === undefined ? "neither was given" : `got ${JSON.stringify(value)}`;
    throw new Error(
      `${FLAG_TARGET} or ${TARGET_VAR} is required and must be "local" or "hosted" (${got}). ` +
        `There is no default -- pass one explicitly so a passing run is unambiguous about which topology it validated.`,
    );
  }
  return value;
}

export function createFullPlatformProofOptions(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): FullPlatformProofOptions {
  const rootDir = resolve(env.DATACORE_PLATFORM_ROOT || defaultRootDir());
  return {
    rootDir,
    env,
    composeProjectName: env.DATACORE_PLATFORM_COMPOSE_PROJECT || `datacore-platform-proof-${process.pid}`,
    target: resolveTarget(argv, env),
  };
}

function usage(): string {
  return [
    "Usage: bash scripts/full-platform-proof.sh --target <local|hosted>",
    "",
    `${FLAG_TARGET} (or ${TARGET_VAR}) is required, no default:`,
    '  local   stand up a fresh docker-compose stack on this machine and validate it',
    '  hosted  validate an already-running topology; requires DATACORE_RUNTIME_URL,',
    "          DATACORE_COORDINATOR_URL, DATACORE_GATEWAY_URL, DATACORE_HTTP_API_KEY,",
    "          and GATEWAY_CALLER_TOKEN in the environment. Never writes the root .env",
    "          and never runs docker compose.",
  ].join("\n");
}

function commandExists(command: string): boolean {
  return Bun.which(command) !== null;
}

function runCommand(cmd: readonly string[], options: { cwd?: string; env?: NodeJS.ProcessEnv; ignoreFailure?: boolean } = {}): CommandResult {
  const proc = Bun.spawnSync([...cmd], {
    cwd: options.cwd,
    env: options.env,
    stdin: "inherit",
    stdout: "inherit",
    stderr: "pipe",
  });
  const stderr = new TextDecoder().decode(proc.stderr);
  if (proc.exitCode !== 0 && !options.ignoreFailure) {
    throw new Error(stderr.trim() || `Command failed (${proc.exitCode}): ${cmd.join(" ")}`);
  }
  return { exitCode: proc.exitCode, stdout: "", stderr };
}

async function requestJson(url: string, init: RequestInit = {}): Promise<JsonObject> {
  const response = await fetch(url, init);
  const text = await response.text();
  if (!response.ok) throw new Error(text || `Request failed (${response.status}): ${url}`);
  return text.trim() ? parseJsonObject(text) : {};
}

async function requestOk(url: string, init: RequestInit = {}): Promise<void> {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error(`Request failed (${response.status}): ${url}`);
}

function sleep(ms: number): Promise<void> {
  return Bun.sleep(ms);
}

async function prepareEnv(rootDir: string, proofProject: string, allocatePorts: (count: number) => Promise<readonly number[]>): Promise<void> {
  const envFile = join(rootDir, ".env");
  if (!existsSync(envFile)) copyFileSync(join(rootDir, ".env.example"), envFile);

  // The host worker bridge gets an allocated port as well. Left unset it
  // inherits DATACORE_WORKER_BRIDGE_PORT=43196 from .env.example, a fixed port
  // inside the Linux ephemeral range that a CI runner can already hold.
  const [runtimePort, coordinatorPort, gatewayPort, providerPort, bridgePort] = await allocatePorts(5);
  updateEnvFile(envFile, {
    DATACORE_RUNTIME_IMAGE: "",
    DATACORE_HTTP_PORT: String(runtimePort),
    DATACORE_HTTP_BASE_URL: "",
    DATACORE_RUNTIME_URL: "",
    COORDINATOR_HTTP_PORT: String(coordinatorPort),
    DATACORE_COORDINATOR_URL: "",
    GATEWAY_HTTP_PORT: String(gatewayPort),
    DATACORE_GATEWAY_URL: "",
    PROVIDER_STUB_PORT: String(providerPort),
    DATACORE_WORKER_BRIDGE_PORT: String(bridgePort),
    DATACORE_COORDINATOR_PROJECT_SCOPE: proofProject,
    DATACORE_WORKER_PROJECT_WORKSPACES: JSON.stringify({ [proofProject]: rootDir }),
  });
}

function requireEnv(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key];
  if (!value) throw new Error(`${key} is required in .env`);
  return value;
}

const HOSTED_RUNTIME_URL_VAR = "DATACORE_RUNTIME_URL";
const HOSTED_COORDINATOR_URL_VAR = "DATACORE_COORDINATOR_URL";
const HOSTED_GATEWAY_URL_VAR = "DATACORE_GATEWAY_URL";
const HOSTED_RUNTIME_API_KEY_VAR = "DATACORE_HTTP_API_KEY";
const HOSTED_GATEWAY_CALLER_TOKEN_VAR = "GATEWAY_CALLER_TOKEN";

function requireHostedEnv(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key];
  if (!value) throw new Error(`${key} is required when ${FLAG_TARGET} hosted.`);
  return value;
}

function composeCleanupCommand(rootDir: string, composeProjectName: string, dockerComposeAvailable: boolean, exists: (command: string) => boolean): string[] {
  return composeArgs(rootDir, composeProjectName, exists, dockerComposeAvailable, [
    "-f",
    "docker-compose.yml",
    "--profile",
    "coordinator",
    "--profile",
    "gateway",
    "down",
    "-v",
    "--remove-orphans",
  ]);
}

// Same stack as the cleanup, read before it is torn down: without this a failed
// proof reported only the last error line (e.g. the gateway's
// provider_request_failed), never the service log that explains it.
function composeFailureLogsCommand(rootDir: string, composeProjectName: string, dockerComposeAvailable: boolean, exists: (command: string) => boolean): string[] {
  return composeArgs(rootDir, composeProjectName, exists, dockerComposeAvailable, [
    "-f",
    "docker-compose.yml",
    "--profile",
    "coordinator",
    "--profile",
    "gateway",
    "logs",
    "--no-color",
    "--tail",
    "60",
  ]);
}

async function waitForCompletedTask(
  url: string,
  headers: HeadersInit,
  taskId: string,
  request: (url: string, init?: RequestInit) => Promise<JsonObject>,
  sleepMs: (ms: number) => Promise<void>,
): Promise<JsonObject> {
  for (let attempt = 0; attempt < 45; attempt += 1) {
    try {
      const payload = await request(url, { headers });
      if (completedTaskMatches(payload, taskId)) return payload;
    } catch {
      // Match the shell proof's curl polling behavior: transient task-read failures are retried.
    }
    await sleepMs(2000);
  }
  throw new Error(`Timed out waiting for task completion for ${taskId}`);
}

function listedTask(payload: JsonObject, taskId: string): JsonObject | undefined {
  const tasks = Array.isArray(payload.tasks) ? payload.tasks : [];
  return tasks.find((task): task is JsonObject =>
    typeof task === "object" && task !== null && (task as JsonObject).task_id === taskId);
}

async function waitForListedTask(
  url: string,
  headers: HeadersInit,
  taskId: string,
  request: (url: string, init?: RequestInit) => Promise<JsonObject>,
  sleepMs: (ms: number) => Promise<void>,
): Promise<JsonObject> {
  for (let attempt = 0; attempt < 45; attempt += 1) {
    try {
      const task = listedTask(await request(url, { headers }), taskId);
      if (task) return task;
    } catch {
      // Transient task-read failures are retried, as in waitForCompletedTask.
    }
    await sleepMs(2000);
  }
  throw new Error(`Timed out waiting for task ${taskId} to exist`);
}

function assertTaskVerdict(task: JsonObject, verdict: string): void {
  const events = Array.isArray(task.events) ? (task.events as JsonObject[]) : [];
  const recorded = events.some((event) =>
    event.type === "task_review_verdict" && (event.context as JsonObject | undefined)?.review_verdict === verdict);
  if (!recorded) {
    throw new Error(
      `Review ${String(task.task_id)} has no ${verdict} task_review_verdict; its events: `
      + JSON.stringify(events.map((event) => event.type)),
    );
  }
}

async function waitForTaskStatus(
  url: string,
  headers: HeadersInit,
  taskId: string,
  status: string,
  request: (url: string, init?: RequestInit) => Promise<JsonObject>,
  sleepMs: (ms: number) => Promise<void>,
): Promise<JsonObject> {
  let lastStatus: unknown;
  for (let attempt = 0; attempt < 45; attempt += 1) {
    try {
      const task = listedTask(await request(url, { headers }), taskId);
      lastStatus = task?.status;
      if (task && task.status === status) return task;
    } catch {
      // Transient task-read failures are retried, as in waitForCompletedTask.
    }
    await sleepMs(2000);
  }
  throw new Error(`Timed out waiting for task ${taskId} to reach ${status} (last seen: ${String(lastStatus)})`);
}

/**
 * The review path against the real Runtime and Coordinator images: the
 * implementation completes, the Coordinator's review auto-dispatcher creates
 * `<impl>-review` for the named reviewer, the compose reviewer
 * (deploy/workers/compose/complete-task.sh) records an approved verdict and
 * the Runtime completes the review in that write, and the auto-dispatcher then
 * settles the verdict into `<impl>-close`. Before 80aa6a0 the compose reviewer
 * marked the review completed without a verdict, which the Runtime refuses, so
 * this path could not finish; no proof exercised it.
 */
async function runApprovedReviewScenario(
  inputs: FullPlatformValidationInputs,
  deps: FullPlatformValidationDependencies,
  runtimeApiBase: string,
  runtimeHeaders: Record<string, string>,
  timestamp: number,
): Promise<string> {
  const implementationTaskId = `platform-proof-impl-${timestamp}`;
  const reviewTaskId = `${implementationTaskId}-review`;
  const closeTaskId = `${implementationTaskId}-close`;
  const project = encodeURIComponent(inputs.proofProject);
  const taskUrl = (taskId: string): string =>
    `${runtimeApiBase}/tasks?project=${project}&task_id=${encodeURIComponent(taskId)}&status=all&limit=10`;

  await deps.json(`${runtimeApiBase}/tasks`, {
    method: "POST",
    headers: { ...runtimeHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({
      assigned_to: "worker-main",
      context: {
        decision_ref: "platform-proof-review-decision",
        metadata: { reviewer_hint: "reviewer-main" },
        phase: "implementation",
        // Explicit opt-out: the stand-in worker completes without evidence, and
        // the auto-dispatcher creates a review only once the lifecycle is ready.
        required_evidence: [],
      },
      project: inputs.proofProject,
      source: "bootstrap",
      summary: "Full-platform review proof implementation",
      task_id: implementationTaskId,
    }),
  });

  for (const taskId of [implementationTaskId, reviewTaskId]) {
    await waitForCompletedTask(taskUrl(taskId), runtimeHeaders, taskId, deps.json, deps.wait);
  }
  await waitForListedTask(taskUrl(closeTaskId), runtimeHeaders, closeTaskId, deps.json, deps.wait);

  const review = await waitForTaskStatus(taskUrl(reviewTaskId), runtimeHeaders, reviewTaskId, "completed", deps.json, deps.wait);
  assertTaskVerdict(review, "approved");
  deps.stdout(`Review follow-through proved for ${implementationTaskId}: review approved, ${closeTaskId} created`);
  return implementationTaskId;
}

/**
 * A reviewer no executor serves, so the auto-created review is never picked up
 * by a worker and the proof records its verdict itself (the proof's API key is
 * an operator identity, like a human reviewer's).
 */
const UNROUTED_PROOF_REVIEWER = "platform-proof-unrouted-reviewer";

/**
 * rework_requested and escalated verdicts against the real Runtime and
 * Coordinator, recorded through the record_review_verdict route:
 *   rework_requested: the Runtime completes the review, and the auto-dispatcher
 *     settles it into `<review>-rework`;
 *   escalated: the Runtime blocks the review, and the auto-dispatcher creates
 *     nothing -- no close, no rework, no second review -- because a blocked
 *     review is not finished (an operator decides).
 */
async function runRecordedVerdictScenario(
  inputs: FullPlatformValidationInputs,
  deps: FullPlatformValidationDependencies,
  runtimeApiBase: string,
  runtimeHeaders: Record<string, string>,
  timestamp: number,
  verdict: "rework_requested" | "escalated",
): Promise<void> {
  const label = verdict === "rework_requested" ? "rework" : "escalate";
  const implementationTaskId = `platform-proof-${label}-${timestamp}`;
  const reviewTaskId = `${implementationTaskId}-review`;
  const project = encodeURIComponent(inputs.proofProject);
  const taskUrl = (taskId: string): string =>
    `${runtimeApiBase}/tasks?project=${project}&task_id=${encodeURIComponent(taskId)}&status=all&limit=10`;
  const jsonHeaders = { ...runtimeHeaders, "Content-Type": "application/json" };

  await deps.json(`${runtimeApiBase}/tasks`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({
      assigned_to: "worker-main",
      context: {
        decision_ref: `platform-proof-${label}-decision`,
        metadata: { reviewer_hint: UNROUTED_PROOF_REVIEWER },
        phase: "implementation",
        required_evidence: [],
      },
      project: inputs.proofProject,
      source: "bootstrap",
      summary: `Full-platform ${label} proof implementation`,
      task_id: implementationTaskId,
    }),
  });
  await waitForCompletedTask(taskUrl(implementationTaskId), runtimeHeaders, implementationTaskId, deps.json, deps.wait);
  await waitForListedTask(taskUrl(reviewTaskId), runtimeHeaders, reviewTaskId, deps.json, deps.wait);

  await deps.json(`${runtimeApiBase}/task-review-verdicts`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({
      content: `Full-platform proof verdict: ${verdict}.`,
      project: inputs.proofProject,
      source: "bootstrap",
      task_id: reviewTaskId,
      verdict,
    }),
  });

  if (verdict === "rework_requested") {
    const review = await waitForTaskStatus(taskUrl(reviewTaskId), runtimeHeaders, reviewTaskId, "completed", deps.json, deps.wait);
    assertTaskVerdict(review, verdict);
    const reworkTaskId = `${reviewTaskId}-rework`;
    await waitForListedTask(taskUrl(reworkTaskId), runtimeHeaders, reworkTaskId, deps.json, deps.wait);
    deps.stdout(`Rework follow-through proved for ${implementationTaskId}: review completed, ${reworkTaskId} created`);
    return;
  }

  const review = await waitForTaskStatus(taskUrl(reviewTaskId), runtimeHeaders, reviewTaskId, "blocked", deps.json, deps.wait);
  assertTaskVerdict(review, verdict);
  // Give the auto-dispatcher several ticks (the compose poll interval is 2 s)
  // to act wrongly, then check it created nothing.
  await deps.wait(12000);
  for (const unexpected of [`${implementationTaskId}-close`, `${reviewTaskId}-rework`, `${implementationTaskId}-review-2`]) {
    const listed = listedTask(await deps.json(taskUrl(unexpected), { headers: runtimeHeaders }), unexpected);
    if (listed) {
      throw new Error(`Escalated review ${reviewTaskId} must not lead to ${unexpected}, but it exists`);
    }
  }
  deps.stdout(`Escalation proved for ${implementationTaskId}: review blocked, no close, rework or second review created`);
}

/**
 * The Coordinator's escalation watchdog against the real stack (Lever B, and
 * the retry fork from f6792f9). The task is created blocked -- the Coordinator
 * never claims a blocked task -- and assigned to the quickstart worker; the
 * proof then writes the worker's escalation signal. The watchdog must fork
 * `<task>-retry-1` at task_complexity=complex with the original's decision
 * link, retire the original as failed, and the real worker must complete the
 * retry. Before c2b3ad2 the Runtime refused both the signal and the fork.
 */
async function runEscalationWatchdogScenario(
  inputs: FullPlatformValidationInputs,
  deps: FullPlatformValidationDependencies,
  runtimeApiBase: string,
  runtimeHeaders: Record<string, string>,
  timestamp: number,
): Promise<void> {
  const taskId = `platform-proof-watchdog-${timestamp}`;
  const retryTaskId = `${taskId}-retry-1`;
  const project = encodeURIComponent(inputs.proofProject);
  const taskUrl = (id: string): string =>
    `${runtimeApiBase}/tasks?project=${project}&task_id=${encodeURIComponent(id)}&status=all&limit=10`;
  const jsonHeaders = { ...runtimeHeaders, "Content-Type": "application/json" };

  await deps.json(`${runtimeApiBase}/tasks`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({
      assigned_to: "worker-main",
      context: {
        decision_ref: "platform-proof-watchdog-decision",
        phase: "implementation",
        required_evidence: [],
      },
      project: inputs.proofProject,
      source: "bootstrap",
      status: "blocked",
      summary: "Full-platform escalation watchdog proof",
      task_id: taskId,
    }),
  });
  // The worker's escalation signal: blocked at the routine tier, asking for more.
  await deps.json(`${runtimeApiBase}/tasks/${encodeURIComponent(taskId)}`, {
    method: "PATCH",
    headers: jsonHeaders,
    body: JSON.stringify({
      content: "Capability ceiling reached at the routine tier; requesting escalation.",
      context: {
        escalation_reason: "proof: capability ceiling",
        escalation_requested: true,
        original_complexity: "routine",
      },
      project: inputs.proofProject,
      source: "bootstrap",
      status: "blocked",
    }),
  });

  const retry = await waitForTaskStatus(taskUrl(retryTaskId), runtimeHeaders, retryTaskId, "completed", deps.json, deps.wait);
  const retryEvents = Array.isArray(retry.events) ? (retry.events as JsonObject[]) : [];
  const retryStart = (retryEvents.find((event) => event.type === "task_start")?.context ?? {}) as JsonObject;
  if (retryStart.retry_of !== taskId || retryStart.task_complexity !== "complex"
    || retryStart.decision_ref !== "platform-proof-watchdog-decision") {
    throw new Error(`Retry ${retryTaskId} does not carry the escalation fork context: ${JSON.stringify(retryStart)}`);
  }
  await waitForTaskStatus(taskUrl(taskId), runtimeHeaders, taskId, "failed", deps.json, deps.wait);
  deps.stdout(`Escalation watchdog proved for ${taskId}: ${retryTaskId} forked at complex and completed, original retired`);
}

/**
 * The Coordinator's recovery watchdog against the real stack. The task is
 * created blocked with the escalation_reason a Coordinator preflight rejection
 * writes; the proof then sends the operator's recovery request naming that
 * failure class (a status-less blocked update, since blocked -> assigned is
 * refused). The watchdog must fork `<task>-retry-1` with the original's decision
 * link, retire the original as failed, and the real worker must complete the
 * retry. Before 68170f4 the Runtime refused the watchdog's audit write, so no
 * recovery could fork.
 */
async function runRecoveryWatchdogScenario(
  inputs: FullPlatformValidationInputs,
  deps: FullPlatformValidationDependencies,
  runtimeApiBase: string,
  runtimeHeaders: Record<string, string>,
  timestamp: number,
): Promise<void> {
  const taskId = `platform-proof-recovery-${timestamp}`;
  const retryTaskId = `${taskId}-retry-1`;
  const failureClass = "project_workspace_mapping_missing";
  const project = encodeURIComponent(inputs.proofProject);
  const taskUrl = (id: string): string =>
    `${runtimeApiBase}/tasks?project=${project}&task_id=${encodeURIComponent(id)}&status=all&limit=10`;
  const jsonHeaders = { ...runtimeHeaders, "Content-Type": "application/json" };

  await deps.json(`${runtimeApiBase}/tasks`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({
      assigned_to: "worker-main",
      context: {
        decision_ref: "platform-proof-recovery-decision",
        escalation_reason: failureClass,
        phase: "implementation",
        required_evidence: [],
      },
      project: inputs.proofProject,
      source: "bootstrap",
      status: "blocked",
      summary: "Full-platform recovery watchdog proof",
      task_id: taskId,
    }),
  });
  // The operator's recovery request after fixing the root cause.
  await deps.json(`${runtimeApiBase}/tasks/${encodeURIComponent(taskId)}`, {
    method: "PATCH",
    headers: jsonHeaders,
    body: JSON.stringify({
      content: "Workspace mapping fixed; requesting recovery.",
      context: {
        metadata: { coordinator_recovery_request: true, expected_failure_class: failureClass },
      },
      project: inputs.proofProject,
      source: "bootstrap",
      status: "blocked",
    }),
  });

  const retry = await waitForTaskStatus(taskUrl(retryTaskId), runtimeHeaders, retryTaskId, "completed", deps.json, deps.wait);
  const retryEvents = Array.isArray(retry.events) ? (retry.events as JsonObject[]) : [];
  const retryStart = (retryEvents.find((event) => event.type === "task_start")?.context ?? {}) as JsonObject;
  if (retryStart.retry_of !== taskId || retryStart.datacore_recovery_actual_failure_class !== failureClass
    || retryStart.decision_ref !== "platform-proof-recovery-decision") {
    throw new Error(`Retry ${retryTaskId} does not carry the recovery fork context: ${JSON.stringify(retryStart)}`);
  }
  await waitForTaskStatus(taskUrl(taskId), runtimeHeaders, taskId, "failed", deps.json, deps.wait);
  deps.stdout(`Recovery watchdog proved for ${taskId}: ${retryTaskId} forked and completed, original retired`);
}

/**
 * The Coordinator's worker-session watchdog against the real stack. This
 * creates an in-progress implementation task and records a stale, resumable
 * Codex session for its assigned worker. The watchdog must fork
 * `<task>-retry-1`, carry the session identity and decision link, and retire
 * the original. The proof executor completes the retry with its deterministic
 * quickstart script; this scenario does not invoke a hosted model worker.
 */
async function runWorkerSessionWatchdogScenario(
  inputs: FullPlatformValidationInputs,
  deps: FullPlatformValidationDependencies,
  runtimeApiBase: string,
  runtimeHeaders: Record<string, string>,
  timestamp: number,
): Promise<void> {
  const taskId = `platform-proof-worker-session-${timestamp}`;
  const retryTaskId = `${taskId}-retry-1`;
  const externalSessionId = `codex-thread-${taskId}`;
  const decisionRef = `platform-proof-worker-session-decision-${timestamp}`;
  const project = encodeURIComponent(inputs.proofProject);
  const taskUrl = (id: string): string =>
    `${runtimeApiBase}/tasks?project=${project}&task_id=${encodeURIComponent(id)}&status=all&limit=10`;
  const jsonHeaders = { ...runtimeHeaders, "Content-Type": "application/json" };

  await deps.json(`${runtimeApiBase}/tasks`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({
      assigned_to: "worker-main",
      context: {
        decision_ref: decisionRef,
        phase: "implementation",
        required_evidence: [],
      },
      project: inputs.proofProject,
      source: "bootstrap",
      status: "in_progress",
      summary: "Full-platform worker-session watchdog proof",
      task_id: taskId,
    }),
  });

  const staleSince = new Date((deps.nowSeconds() - 2 * 60 * 60) * 1000).toISOString();
  const sessionEvent = await deps.json(`${runtimeApiBase}/events`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({
      content: "Full-platform proof seeded a stale resumable worker session.",
      context: {
        external_session_id: externalSessionId,
        last_used_at: staleSince,
        opened_at: staleSince,
        resume_supported: true,
        state: "stale",
        task_id: taskId,
        tool: "codex",
      },
      project: inputs.proofProject,
      source: "worker-main",
      type: "worker_session",
    }),
  });
  const sessionEventId = sessionEvent.event_id;
  if (typeof sessionEventId !== "string" || sessionEventId.length === 0) {
    throw new Error(`Runtime did not return the seeded worker-session event id for ${taskId}`);
  }

  const retry = await waitForTaskStatus(taskUrl(retryTaskId), runtimeHeaders, retryTaskId, "completed", deps.json, deps.wait);
  const retryEvents = Array.isArray(retry.events) ? (retry.events as JsonObject[]) : [];
  const retryStart = (retryEvents.find((event) => event.type === "task_start")?.context ?? {}) as JsonObject;
  const retryDispatch = (retryEvents.find((event) => event.type === "coordination_dispatched")?.context ?? {}) as JsonObject;
  if (retryStart.retry_of !== taskId
    || retryStart.decision_ref !== decisionRef
    || retryStart.datacore_recovery_reason !== "stale_worker_session"
    || retryStart.datacore_recovery_external_session_id !== externalSessionId
    || retryStart.datacore_recovery_worker_session_event_id !== sessionEventId
    || retryStart.datacore_recovery_worker_tool !== "codex"
    || retryDispatch.session_dispatch_mode !== "resumed"
    || retryDispatch.external_session_id !== externalSessionId
    || retryDispatch.worker_session_event_id !== sessionEventId
    || retryDispatch.worker_tool !== "codex"
    || retryDispatch.recovery_reason !== "stale_worker_session") {
    throw new Error(
      `Retry ${retryTaskId} did not carry and resume the stale worker session: `
        + JSON.stringify({ taskStart: retryStart, dispatch: retryDispatch }),
    );
  }
  await waitForTaskStatus(taskUrl(taskId), runtimeHeaders, taskId, "failed", deps.json, deps.wait);
  deps.stdout(`Worker-session watchdog proved for ${taskId}: ${retryTaskId} forked from ${sessionEventId} and completed, original retired`);
}

/**
 * Task listings against the real stack keep a task's memory events out. A
 * task is created and completed by the real worker, then a note and a lesson
 * are logged against it. The Postgres-backed listing must keep `events` to
 * the task's own task_* and coordination_* events and carry no memory_events
 * field: every reader of `events` (the Coordinator's dispatch context,
 * reviewer hint, recovery failure class, the task brief's handle) assumes each
 * entry is the task's own. The note carries a phase and a workspace because
 * those are what leaked when the task-history memory gate mixed them in; the
 * gate was removed on 2026-09-25 (operator decision).
 */
async function runTaskHistoryMemoryEventsScenario(
  inputs: FullPlatformValidationInputs,
  deps: FullPlatformValidationDependencies,
  runtimeApiBase: string,
  runtimeHeaders: Record<string, string>,
  timestamp: number,
): Promise<void> {
  const taskId = `platform-proof-memory-${timestamp}`;
  const taskUrl =
    `${runtimeApiBase}/tasks?project=${encodeURIComponent(inputs.proofProject)}&task_id=${encodeURIComponent(taskId)}&status=all&limit=10`;
  const jsonHeaders = { ...runtimeHeaders, "Content-Type": "application/json" };

  await deps.json(`${runtimeApiBase}/tasks`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({
      assigned_to: "worker-main",
      project: inputs.proofProject,
      source: "bootstrap",
      summary: "Full-platform task-history memory events proof",
      task_id: taskId,
    }),
  });
  await waitForTaskStatus(taskUrl, runtimeHeaders, taskId, "completed", deps.json, deps.wait);

  for (const memoryEvent of [
    {
      content: "Proof note logged against a completed task.",
      context: {
        memory_kind: "manual_note",
        metadata: { workspace: "/not/the/task/workspace" },
        phase: "review",
        task_id: taskId,
      },
      type: "note",
    },
    {
      content: "Proof lesson logged against a completed task.",
      context: { memory_kind: "lesson", phase: "close", task_id: taskId },
      type: "lesson",
    },
  ]) {
    await deps.json(`${runtimeApiBase}/events`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ ...memoryEvent, project: inputs.proofProject, source: "bootstrap" }),
    });
  }

  const task = listedTask(await deps.json(taskUrl, { headers: runtimeHeaders }), taskId);
  if (!task) throw new Error(`Task ${taskId} is missing from the listing after its memory events were logged`);
  const events = Array.isArray(task.events) ? (task.events as JsonObject[]) : [];
  const foreign = events.filter((event) => {
    const type = typeof event.type === "string" ? event.type : "";
    return !isTaskScopedWorkflowEventType(type);
  });
  if (foreign.length > 0) {
    throw new Error(`Task ${taskId} lists memory events among its lifecycle events: ${JSON.stringify(foreign.map((event) => event.type))}`);
  }
  if ("memory_events" in task) {
    throw new Error(`Task ${taskId} carries a memory_events field; the task-history memory gate was removed`);
  }
  if (task.event_count !== events.length) {
    throw new Error(`Task ${taskId} event_count ${String(task.event_count)} does not match its ${events.length} lifecycle events`);
  }
  deps.stdout(
    `Task listing kept memory events out for ${taskId}: a note and a lesson logged, none among its ${events.length} lifecycle events`,
  );
}

interface FullPlatformValidationInputs {
  readonly runtimeBase: string;
  readonly coordinatorBase: string;
  readonly gatewayBase: string;
  readonly runtimeApiKey: string;
  readonly gatewayCallerToken: string;
  readonly proofProject: string;
  /**
   * Run the review and escalation-watchdog scenarios. Local target only: they
   * rely on the compose stack's quickstart worker and reviewer and on the proof
   * turning the review auto-dispatcher and escalation watchdog on, none of
   * which a hosted target is assumed to have; running them there would also
   * create tasks on the deployment.
   */
  readonly includeLifecycleScenarios: boolean;
}

interface FullPlatformValidationDependencies {
  readonly json: (url: string, init?: RequestInit) => Promise<JsonObject>;
  readonly ok: (url: string, init?: RequestInit) => Promise<void>;
  readonly wait: (ms: number) => Promise<void>;
  readonly nowSeconds: () => number;
  readonly stdout: (message: string) => void;
}

/**
 * The actual assertion: create a task, watch it complete through the
 * coordinator/worker path, make a gateway request, confirm the expected
 * events landed, and confirm all three services report ready. Target-
 * agnostic -- it only knows base URLs and credentials, never how they were
 * resolved, so the same validation proves either topology.
 */
async function runFullPlatformValidation(inputs: FullPlatformValidationInputs, deps: FullPlatformValidationDependencies): Promise<void> {
  const runtimeApiBase = `${inputs.runtimeBase}/api/v1`;
  const runtimeHeaders = { Authorization: `Bearer ${inputs.runtimeApiKey}` };
  const timestamp = deps.nowSeconds();
  const taskId = `platform-proof-task-${timestamp}`;
  const requestId = `platform-proof-request-${timestamp}`;

  await deps.json(`${runtimeApiBase}/tasks`, {
    method: "POST",
    headers: { ...runtimeHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({
      assigned_to: "worker-main",
      project: inputs.proofProject,
      source: "bootstrap",
      summary: "Full-platform proof task",
      task_id: taskId,
    }),
  });

  await waitForCompletedTask(
    `${runtimeApiBase}/tasks?project=${encodeURIComponent(inputs.proofProject)}&task_id=${taskId}&status=all&limit=10`,
    runtimeHeaders,
    taskId,
    deps.json,
    deps.wait,
  );

  if (inputs.includeLifecycleScenarios) {
    await runApprovedReviewScenario(inputs, deps, runtimeApiBase, runtimeHeaders, timestamp);
    await runRecordedVerdictScenario(inputs, deps, runtimeApiBase, runtimeHeaders, timestamp, "rework_requested");
    await runRecordedVerdictScenario(inputs, deps, runtimeApiBase, runtimeHeaders, timestamp, "escalated");
    await runEscalationWatchdogScenario(inputs, deps, runtimeApiBase, runtimeHeaders, timestamp);
    await runRecoveryWatchdogScenario(inputs, deps, runtimeApiBase, runtimeHeaders, timestamp);
    await runWorkerSessionWatchdogScenario(inputs, deps, runtimeApiBase, runtimeHeaders, timestamp);
    await runTaskHistoryMemoryEventsScenario(inputs, deps, runtimeApiBase, runtimeHeaders, timestamp);
  }

  const allowResponse = await deps.json(`${inputs.gatewayBase}/v1/requests`, {
    method: "POST",
    headers: { Authorization: `Bearer ${inputs.gatewayCallerToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      input: "Full platform proof request.",
      model: "gpt-4o-mini",
      project: inputs.proofProject,
      provider: "openai-compatible",
      request_id: requestId,
    }),
  });
  assertGatewaySuccess(allowResponse, requestId);

  const requiredEventTypes = [
    "coordination_claimed",
    "coordination_dispatched",
    "task_complete",
    "gateway_request_recorded",
    "gateway_usage_recorded",
  ] as const;
  const eventPages = await Promise.all(requiredEventTypes.map((type) =>
    deps.json(
      `${runtimeApiBase}/events?project=${encodeURIComponent(inputs.proofProject)}&type=${encodeURIComponent(type)}&limit=100`,
      { headers: runtimeHeaders },
    ),
  ));
  const events = {
    events: eventPages.flatMap((page) => Array.isArray(page.events) ? page.events : []),
  };
  assertPlatformEvents(events, taskId, requestId);

  await deps.ok(`${inputs.runtimeBase}/ready`);
  await deps.ok(`${inputs.coordinatorBase}/ready`);
  await deps.ok(`${inputs.gatewayBase}/ready`);

  deps.stdout(`Full-platform proof passed for task ${taskId} and request ${requestId}`);
}

async function runLocalTarget(
  options: FullPlatformProofOptions,
  proofProject: string,
  allocatePorts: (count: number) => Promise<readonly number[]>,
  bootstrap: (options: BootstrapRunOptions) => Promise<number>,
  exists: (command: string) => boolean,
  run: (cmd: readonly string[], options?: { cwd?: string; env?: NodeJS.ProcessEnv; ignoreFailure?: boolean }) => CommandResult,
  validationDeps: FullPlatformValidationDependencies,
  stderr: (message: string) => void,
): Promise<number> {
  const rootDir = options.rootDir;
  const envFile = join(rootDir, ".env");
  const env = { ...options.env, DATACORE_PLATFORM_COMPOSE_PROJECT: options.composeProjectName };
  // Compose interpolates docker-compose.yml from its environment, which must be
  // the one the bootstrap used: the proof's generated .env merged over the
  // operator env with mergeEnvFileOverOperatorEnv, so a blank .env placeholder
  // (e.g. DATACORE_RUNTIME_IMAGE=) never erases the value the operator set. With
  // the bare process env, `logs` and `down` failed on DATACORE_RUNTIME_DATA_DIR;
  // with a plain spread they failed on DATACORE_RUNTIME_IMAGE.
  const composeEnv = (): NodeJS.ProcessEnv => {
    try {
      return mergeEnvFileOverOperatorEnv(parseShellEnvText(readFileSync(envFile, "utf8")), env);
    } catch {
      return env;
    }
  };

  let dockerComposeAvailable = false;
  try {
    await prepareEnv(rootDir, proofProject, allocatePorts);
    dockerComposeAvailable = run(["docker", "compose", "version"], { cwd: rootDir, env, ignoreFailure: true }).exitCode === 0;

    const bootstrapExit = await bootstrap({
      rootDir,
      env: {
        ...env,
        DATACORE_COORDINATOR_PROJECT_SCOPE: proofProject,
        DATACORE_BOOTSTRAP_EXECUTOR_CONFIG_PATH: "/opt/datacore-platform/services/coordinator/deploy/compose/executors.worker-session-proof.json",
        DATACORE_BOOTSTRAP_WORKER_REGISTRY_PROFILE: "quickstart",
        // The review scenario needs the Coordinator's review auto-dispatcher,
        // which is default-off in coordinator.env.example (dcp2 runs it on).
        DATACORE_BOOTSTRAP_REVIEW_AUTO_DISPATCHER_ENABLED: "true",
        // The escalation-watchdog scenario needs the watchdog, default-off too.
        DATACORE_BOOTSTRAP_COORDINATION_ESCALATION_WATCHDOG_ENABLED: "true",
        DATACORE_BOOTSTRAP_COORDINATION_RECOVERY_WATCHDOG_ENABLED: "true",
        DATACORE_BOOTSTRAP_WORKER_SESSION_WATCHDOG_ENABLED: "true",
      },
    });
    if (bootstrapExit !== 0) return bootstrapExit;

    const proofEnv = { ...env, ...parseShellEnvText(readFileSync(envFile, "utf8")) };
    const runtimePort = requireEnv(proofEnv, "DATACORE_HTTP_PORT");
    const coordinatorPort = requireEnv(proofEnv, "COORDINATOR_HTTP_PORT");
    const gatewayPort = requireEnv(proofEnv, "GATEWAY_HTTP_PORT");

    await runFullPlatformValidation(
      {
        runtimeBase: buildLocalHttpBaseUrl(runtimePort),
        coordinatorBase: buildLocalHttpBaseUrl(coordinatorPort),
        gatewayBase: buildLocalHttpBaseUrl(gatewayPort),
        runtimeApiKey: requireEnv(proofEnv, "DATACORE_HTTP_API_KEY"),
        gatewayCallerToken: requireEnv(proofEnv, "GATEWAY_CALLER_TOKEN"),
        includeLifecycleScenarios: true,
        proofProject,
      },
      validationDeps,
    );
    return 0;
  } catch (error) {
    stderr(error instanceof Error ? error.message : String(error));
    const logs = run(composeFailureLogsCommand(rootDir, options.composeProjectName, dockerComposeAvailable, exists), { cwd: rootDir, env: composeEnv(), ignoreFailure: true });
    stderr(`--- full-platform proof failed; recent service logs ---\n${logs.stdout}${logs.stderr}`);
    return 1;
  } finally {
    const cleanup = composeCleanupCommand(rootDir, options.composeProjectName, dockerComposeAvailable, exists);
    run(cleanup, { cwd: rootDir, env: composeEnv(), ignoreFailure: true });
  }
}

async function runHostedTarget(
  options: FullPlatformProofOptions,
  proofProject: string,
  validationDeps: FullPlatformValidationDependencies,
  stderr: (message: string) => void,
): Promise<number> {
  try {
    await runFullPlatformValidation(
      {
        runtimeBase: requireHostedEnv(options.env, HOSTED_RUNTIME_URL_VAR),
        coordinatorBase: requireHostedEnv(options.env, HOSTED_COORDINATOR_URL_VAR),
        gatewayBase: requireHostedEnv(options.env, HOSTED_GATEWAY_URL_VAR),
        runtimeApiKey: requireHostedEnv(options.env, HOSTED_RUNTIME_API_KEY_VAR),
        gatewayCallerToken: requireHostedEnv(options.env, HOSTED_GATEWAY_CALLER_TOKEN_VAR),
        includeLifecycleScenarios: false,
        proofProject,
      },
      validationDeps,
    );
    return 0;
  } catch (error) {
    stderr(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

export async function runFullPlatformProof(
  options: FullPlatformProofOptions,
  dependencies: FullPlatformProofDependencies = {},
): Promise<number> {
  const allocatePorts = dependencies.allocatePorts ?? allocateProofPorts;
  const bootstrap = dependencies.bootstrap ?? ((bootstrapOptions) => runBootstrapPlatform({ rootDir: bootstrapOptions.rootDir, env: bootstrapOptions.env }));
  const exists = dependencies.commandExists ?? commandExists;
  const run = dependencies.runCommand ?? runCommand;
  const validationDeps: FullPlatformValidationDependencies = {
    json: dependencies.requestJson ?? requestJson,
    ok: dependencies.requestOk ?? requestOk,
    wait: dependencies.sleep ?? sleep,
    nowSeconds: dependencies.nowSeconds ?? (() => Math.floor(Date.now() / 1000)),
    stdout: dependencies.stdout ?? console.log,
  };
  const stderr = dependencies.stderr ?? console.error;

  const proofProject = options.env.DATACORE_PROOF_PROJECT?.trim();
  if (!proofProject) {
    throw new Error("DATACORE_PROOF_PROJECT is required; choose an explicit proof project.");
  }

  if (options.target === "hosted") {
    return runHostedTarget(options, proofProject, validationDeps, stderr);
  }
  return runLocalTarget(options, proofProject, allocatePorts, bootstrap, exists, run, validationDeps, stderr);
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const [command, ...rest] = argv;
  const effectiveArgs = command === "run" ? rest : command === undefined ? [] : argv;

  if (effectiveArgs.includes("--help") || effectiveArgs.includes("-h") || command === "--help" || command === "-h") {
    console.log(usage());
    return 0;
  }
  if (command !== "run" && command !== undefined) {
    console.error(`Unexpected argument: ${command}${rest.length > 0 ? ` ${rest.join(" ")}` : ""}`);
    return 1;
  }

  try {
    return await runFullPlatformProof(createFullPlatformProofOptions(effectiveArgs));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
