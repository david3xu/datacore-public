import { basename, join, resolve, sep } from "node:path";
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { indexTaskEvents } from "./event-index.ts";
import { effectiveEventView, unassignedWorkflowReason } from "./event-normalization.ts";
import { occurredAtIso } from "./event-time.ts";
import { summariseTasks } from "./task-summary.ts";
import { fetchAllEvents } from "./fetch-events.ts";
import {
  collectRunLogs,
  indexRunLogsByTask,
  readRunLog,
  trajectoryFileName,
  type RenderedRunLog,
} from "./run-logs.ts";
import { renderTaskTrajectory } from "./render.ts";
import { renderAgentsIndex, renderBundleReadme, renderRawSessionsIndex } from "./documents.ts";
import { writeJson } from "../json.ts";
import { resetDirectory } from "../files.ts";

export interface TraceBundleInput {
  readonly project: string;
  readonly runtimeUrl: string;
  readonly runtimeToken: string;
  readonly runsDir: string;
  readonly outDir: string;
  readonly fetchImpl?: typeof fetch;
}

export interface TraceBundleResult {
  readonly discoveredRunLogCount: number;
  readonly eventCount: number;
  readonly excludedRunLogCount: number;
  readonly renderedCount: number;
  readonly runLogCount: number;
  readonly taskCount: number;
  readonly unassignedWorkflowEventCount: number;
  readonly outDir: string;
}

export async function buildAgentTraceBundle(input: TraceBundleInput): Promise<TraceBundleResult> {
  const events = await fetchAllEvents(input);
  const discoveredRunLogs = collectRunLogs(input.runsDir);
  const taskEventIndex = indexTaskEvents(events);
  const tasks = summariseTasks(events, taskEventIndex);
  const unassignedWorkflowEvents = taskEventIndex.unassignedWorkflowEvents;
  const unassignedWorkflowRows = unassignedWorkflowEvents.map((event) => {
    const view = taskEventIndex.effectiveViewsByEvent.get(event) ?? effectiveEventView(event);
    return {
      effectiveType: view.type,
      event,
      occurredAt: occurredAtIso(event),
      reason: unassignedWorkflowReason(view),
    };
  });

  const exclusions = {
    invalid_metadata: 0,
    missing_metadata: 0,
    other_project: 0,
    unreadable: 0,
  };
  const runLogs: string[] = [];
  const parsedLogs: RenderedRunLog[] = [];
  for (const path of discoveredRunLogs) {
    const parsed = readRunLog(path);
    if (!parsed) {
      exclusions.unreadable += 1;
      continue;
    }
    if (parsed.metadataStatus === "invalid") {
      exclusions.invalid_metadata += 1;
      continue;
    }
    if (parsed.metadataStatus !== "verified" || !parsed.metadata) {
      exclusions.missing_metadata += 1;
      continue;
    }
    if (parsed.metadata.project !== input.project) {
      exclusions.other_project += 1;
      continue;
    }
    runLogs.push(path);
    parsedLogs.push(parsed);
  }
  const logsByTask = indexRunLogsByTask(tasks, parsedLogs, input.project);
  const excludedRunLogCount = discoveredRunLogs.length - runLogs.length;

  const shippedLogsDir = resolve(input.outDir, "agent-run-logs");
  const sourceRunsDir = resolve(input.runsDir);
  if (sourceRunsDir === shippedLogsDir || sourceRunsDir.startsWith(`${shippedLogsDir}${sep}`)) {
    throw new Error("runsDir must not be the bundle's agent-run-logs output directory or a child of it.");
  }

  // Regeneration must replace owned directories, not accumulate into them.
  // Otherwise a log deliberately excluded this time remains physically shipped
  // from the previous export.
  resetDirectory(shippedLogsDir);
  rmSync(join(input.outDir, "trajectories"), { force: true, recursive: true });

  for (const path of runLogs) {
    copyFileSync(path, join(shippedLogsDir, basename(path)));
  }

  writeFileSync(
    join(input.outDir, "runtime-events.jsonl"),
    events.map((event) => JSON.stringify(event)).join("\n") + (events.length ? "\n" : ""),
    "utf8",
  );
  writeJson(join(input.outDir, "manifest.json"), {
    agent_run_logs: runLogs.map((path) => basename(path)),
    event_count: events.length,
    generated_at: new Date().toISOString(),
    project: input.project,
    run_log_selection: {
      discovered: discoveredRunLogs.length,
      excluded: excludedRunLogCount,
      exclusion_reasons: exclusions,
      shipped: runLogs.length,
    },
    tasks,
    unassigned_workflow_events: unassignedWorkflowRows.map(({ effectiveType, event, occurredAt, reason }) => ({
      effective_type: effectiveType,
      event_id: event.event_id,
      occurred_at: occurredAt,
      reason,
      source: event.source,
      stored_type: event.type,
    })),
  });
  writeFileSync(
    join(input.outDir, "README.md"),
    renderBundleReadme(
      input.project,
      events,
      runLogs,
      tasks,
      discoveredRunLogs.length,
      exclusions,
      unassignedWorkflowEvents.length,
    ),
    "utf8",
  );
  writeFileSync(join(input.outDir, "MIGRATION-GAPS.md"), [
    `# Unassigned workflow events — ${input.project}`,
    "",
    `${unassignedWorkflowEvents.length} task-scoped workflow event(s) could not be joined to a task.`,
    "They remain byte-for-byte in `runtime-events.jsonl`; this table makes the evidence gap visible.",
    "",
    "| Event | Occurred | Stored type | Effective type | Source | Reason |",
    "|---|---|---|---|---|---|",
    ...unassignedWorkflowRows.map(({ effectiveType, event, occurredAt, reason }) =>
      `| \`${event.event_id}\` | ${occurredAt} | \`${event.type}\` | \`${effectiveType}\` | \`${event.source}\` | ${reason} |`),
    "",
  ].join("\n"), "utf8");

  writeFileSync(join(input.outDir, "AGENTS.md"), renderAgentsIndex(input.project, tasks, parsedLogs), "utf8");
  writeFileSync(
    join(input.outDir, "RAW-SESSIONS.md"),
    renderRawSessionsIndex(input.project, runLogs, parsedLogs, tasks, discoveredRunLogs.length, exclusions, logsByTask),
    "utf8",
  );

  // Rendered trajectories: the joined, readable form. The JSONL and run logs
  // above are the raw record; these are the deliverable a reader can follow.
  mkdirSync(join(input.outDir, "trajectories"), { recursive: true });
  let rendered = 0;
  for (const task of tasks) {
    const taskId = String(task.task_id);
    const taskEvents = taskEventIndex.byTaskId.get(taskId) ?? [];
    if (taskEvents.length === 0) continue;
    const taskJoinId = typeof task.task_id === "string" ? task.task_id.trim() : "";
    const logs = logsByTask.get(taskJoinId) ?? [];
    const relatedFeedbackEvents = taskEventIndex.relatedReviewsByTaskId.get(taskId) ?? [];
    writeFileSync(
      join(input.outDir, "trajectories", trajectoryFileName(taskId)),
      renderTaskTrajectory({
        effectiveViewsByEvent: taskEventIndex.effectiveViewsByEvent,
        events: taskEvents,
        relatedFeedbackEvents,
        runLogs: logs,
        taskId,
      }),
      "utf8",
    );
    rendered += 1;
  }

  return {
    discoveredRunLogCount: discoveredRunLogs.length,
    eventCount: events.length,
    excludedRunLogCount,
    outDir: input.outDir,
    renderedCount: rendered,
    runLogCount: runLogs.length,
    taskCount: tasks.length,
    unassignedWorkflowEventCount: unassignedWorkflowEvents.length,
  };
}
