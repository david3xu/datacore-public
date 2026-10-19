// Builds concise prompt context from task and workspace state.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
  toWorkspaceIntentContext,
  type WorkspaceIntent,
} from "@datacore/lifecycle-vocabulary";
import { catalogWorkerForAgentId } from "../workers/cli-resolver";
import type { TaskComplexity } from "./types";

const codexSessionCaptureStep = `0. Before any other action, capture this session so future dispatches can resume it.
   Read the value of the CODEX_THREAD_ID environment variable from your shell.
   Then call the datacore log_event tool with these arguments:
     type: "worker_session"
     source: "{assigned_to}"
     content: "Worker session opened for {task_id}."
     context:
       external_session_id: <value of $CODEX_THREAD_ID>
       tool: "{tool}"
       task_id: "{task_id}"
       state: "active"
       resume_supported: true
       opened_at: <current UTC time in ISO-8601 format>
       last_used_at: <same value as opened_at>
   This makes your session resumable. Future dispatches for the same task
   can continue this exact Codex thread instead of starting cold.

`;

export function roleBoundaryForWorker(agentId: string): string {
  if (agentId.includes("lifecycle-operator") || agentId.includes("recovery-operator")) {
    return [
      "ROLE_BOUNDARY:",
      "- You are a lifecycle recovery operator.",
      "- Own only prepared recovery writes: missing review verdicts, continuation/wake repair, and terminal status repair after evidence is present.",
      "- Do not re-mark, re-judge, implement product changes, or fabricate evidence.",
      "- Stop on Runtime rejection and report the blocker instead of continuing blindly.",
    ].join("\n");
  }
  const worker = catalogWorkerForAgentId(agentId);
  if (worker?.phases.includes("implementation") || worker?.phases.includes("rework")) {
    return [
      "ROLE_BOUNDARY:",
      "- You are an implementation/rework worker.",
      "- Own focused build, fix, and rework execution for this assigned task.",
      "- Do not self-approve final review; hand off when review is required.",
      "- Do not manage team routing or assign work to other agents unless the task explicitly asks for a handoff note.",
    ].join("\n");
  }
  if (worker?.phases.includes("review")) {
    return [
      "ROLE_BOUNDARY:",
      "- You are a review worker.",
      "- Own critique, QA, second opinion, and approve/rework recommendations for this assigned task.",
      "- Do not silently patch implementation; request rework when changes are needed.",
      "- Do not coordinate the team; review workers are not workflow coordinators.",
    ].join("\n");
  }
  return [
    "ROLE_BOUNDARY:",
    "- You are a dispatched worker for this assigned task.",
    "- Stay inside the task scope and write evidence back to Runtime.",
    "- Do not bypass Runtime or Coordinator.",
  ].join("\n");
}

export function buildPrompt(
  taskId: string,
  project: string,
  assignedTo: string,
  summary: string,
  taskType: string,
  workspaceIntent?: WorkspaceIntent,
  taskBriefEventId?: string,
  taskComplexity?: TaskComplexity,
  recentWorkspaceFiles?: readonly string[],
  priorAttempt?: PriorAttemptState,
): string {
  let sessionCaptureStep = "";
  const worker = catalogWorkerForAgentId(assignedTo);
  if (worker?.cli === "codex") {
    sessionCaptureStep = codexSessionCaptureStep
      .replaceAll("{assigned_to}", assignedTo)
      .replaceAll("{task_id}", taskId)
      .replaceAll("{tool}", worker.cli);
  }

  return `${taskId}
PROJECT: ${project}
ASSIGNED_TO: ${assignedTo}
TASK_TYPE: ${taskType || "task"}
${taskBriefEventIdPrompt(taskBriefEventId)}${priorAttemptPrompt(priorAttempt)}${recentWorkspaceFilesPrompt(recentWorkspaceFiles)}${workspaceIntentPrompt(workspaceIntent)}
SUMMARY: ${summary}

You were dispatched by Datacore Coordinator.
${roleBoundaryForWorker(assignedTo)}
${routineTierEscalationPrompt(taskComplexity)}
Use the normal Datacore workflow for this task:
${sessionCaptureStep}1. call warm_start for ${taskId}
2. perform the work inside your role boundary
3. update the task in Runtime yourself when complete, blocked, failed, or when review verdict is ready
`;
}

export function workspaceIntentPrompt(intent: WorkspaceIntent | undefined): string {
  if (!intent) {
    return "";
  }
  const context = toWorkspaceIntentContext(intent);
  return `WORKSPACE_INTENT: ${JSON.stringify(context)}
`;
}

/** Adds the Coordinator brief id when one is available. */
export function taskBriefEventIdPrompt(taskBriefEventId: string | undefined): string {
  if (!taskBriefEventId) {
    return "";
  }
  return `TASK_BRIEF_EVENT_ID: ${taskBriefEventId}
`;
}

/** Adds capability-escalation guidance for routine-effort dispatches. */
export function routineTierEscalationPrompt(taskComplexity: TaskComplexity | undefined): string {
  if (taskComplexity !== "routine") {
    return "";
  }
  return `
TIER: routine (cheaper-tier model)
If you determine this task genuinely requires a more capable
model — not just because the work is hard, but because the tier
you are running on cannot reason about the problem — request
escalation by calling the Datacore update_task tool with:
    status: "blocked"
    context.escalation_requested: true
    context.original_complexity: "routine"
    context.escalation_reason: "<one short sentence explaining what
      capability you needed>"
Then exit cleanly. An operator (or, in a future release, the
Coordinator's escalation watchdog) will re-dispatch the task on a
higher tier. Do NOT use this signal for tasks that are merely
long-running or that need more shell exploration — only for
capability ceilings.
`;
}

/** Bounds git lookups and prompt growth for workspace hints. */
export const WORKSPACE_HINT_GIT_TIMEOUT_MS = 5_000;
export const WORKSPACE_HINT_FILE_LIMIT = 20;

/** Returns recent changed files, capped; lookup failures omit the hint. */
export function collectRecentWorkspaceFiles(workspace: string, depth: number): readonly string[] {
  if (!workspace || !existsSync(workspace)) {
    return [];
  }
  let result: ReturnType<typeof spawnSync> | undefined;
  try {
    result = spawnSync("git", ["diff", "--name-only", `HEAD~${depth}..HEAD`], {
      cwd: workspace,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: WORKSPACE_HINT_GIT_TIMEOUT_MS,
    });
  } catch {
    return [];
  }
  if (!result || result.status !== 0 || typeof result.stdout !== "string") {
    return [];
  }
  const files = result.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return files.slice(0, WORKSPACE_HINT_FILE_LIMIT);
}

/** Formats recent workspace files for the dispatch prompt. */
export function recentWorkspaceFilesPrompt(files: readonly string[] | undefined): string {
  if (!files || files.length === 0) {
    return "";
  }
  const indented = files.map((file) => `  ${file}`).join("\n");
  return `RECENT_WORKSPACE_FILES (changed in this workspace's recent commits):
${indented}
`;
}

/** What a previous dispatch of this task left in the workspace. */
export interface PriorAttemptState {
  readonly attempt: number;
  readonly workspace: string;
  readonly head?: string;
  readonly headSubject?: string;
  readonly trackedFiles?: number;
  readonly dirtyFiles?: number;
}

function gitOutput(workspace: string, args: readonly string[]): string | undefined {
  let result: ReturnType<typeof spawnSync> | undefined;
  try {
    result = spawnSync("git", [...args], {
      cwd: workspace,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: WORKSPACE_HINT_GIT_TIMEOUT_MS,
    });
  } catch {
    return undefined;
  }
  if (!result || result.status !== 0 || typeof result.stdout !== "string") {
    return undefined;
  }
  return result.stdout.trim();
}

/** Captures best-effort workspace state before retrying a task. */
export function readPriorAttemptState(
  attempt: number,
  workspace: string,
): PriorAttemptState | undefined {
  if (!Number.isInteger(attempt) || attempt < 2 || !workspace) {
    return undefined;
  }
  if (!existsSync(workspace)) {
    return { attempt, workspace };
  }
  const head = gitOutput(workspace, ["rev-parse", "HEAD"]);
  const headSubject = head ? gitOutput(workspace, ["log", "-1", "--format=%s"]) : undefined;
  const tracked = gitOutput(workspace, ["ls-files"]);
  const dirty = gitOutput(workspace, ["status", "--porcelain"]);
  const countLines = (value: string | undefined): number | undefined =>
    value === undefined ? undefined : value ? value.split("\n").length : 0;
  const trackedFiles = countLines(tracked);
  const dirtyFiles = countLines(dirty);

  return {
    attempt,
    workspace,
    ...(head ? { head } : {}),
    ...(headSubject ? { headSubject } : {}),
    ...(trackedFiles === undefined ? {} : { trackedFiles }),
    ...(dirtyFiles === undefined ? {} : { dirtyFiles }),
  };
}

/** Formats prior-attempt context for the worker prompt. */
export function priorAttemptPrompt(state: PriorAttemptState | undefined): string {
  if (!state) {
    return "";
  }
  const lines = [
    `PREVIOUS_ATTEMPT (this is attempt ${state.attempt}; an earlier worker already ran this task):`,
    `  workspace: ${state.workspace}`,
  ];
  if (state.head) {
    lines.push(`  git HEAD: ${state.head}${state.headSubject ? ` — ${state.headSubject}` : ""}`);
  } else {
    lines.push("  git HEAD: none (no repository, or git unreadable)");
  }
  if (state.trackedFiles !== undefined) {
    lines.push(`  tracked files: ${state.trackedFiles}`);
  }
  if (state.dirtyFiles !== undefined) {
    lines.push(`  uncommitted changes: ${state.dirtyFiles}`);
  }
  lines.push(
    "  The earlier attempt may have completed the work and failed only to record it.",
    "  INSPECT the workspace and verify against the summary BEFORE building anything.",
    "  If the work is already done, verify it, then record the outcome — do not rebuild it.",
    "  Do not force-push or rewrite history you did not create in this session.",
  );
  return `${lines.join("\n")}\n`;
}
