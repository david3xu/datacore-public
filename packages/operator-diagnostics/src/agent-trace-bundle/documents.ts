import { statSync } from "node:fs";
import { basename } from "node:path";
import { arrayOrEmpty, type JsonObject } from "../json.ts";
import type { RuntimeEvent } from "./event-normalization.ts";
import type { RenderedRunLog } from "./run-logs.ts";
import { indexRunLogsByTask, trajectoryFileName } from "./run-logs.ts";

interface RunLogExclusions {
  readonly invalid_metadata: number;
  readonly missing_metadata: number;
  readonly other_project: number;
  readonly unreadable: number;
}

function addAgentTask(byAgent: Map<string, Set<string>>, agent: string, taskId: string): void {
  byAgent.set(agent, (byAgent.get(agent) ?? new Set<string>()).add(taskId));
}

export function renderAgentsIndex(
  project: string,
  tasks: readonly JsonObject[],
  parsedLogs: readonly RenderedRunLog[],
): string {
  const byAgent = new Map<string, Set<string>>();
  const renderedTaskIds = new Set<string>();
  for (const task of tasks) {
    const taskId = String(task.task_id);
    renderedTaskIds.add(taskId);
    for (const agent of arrayOrEmpty(task.agents)) {
      if (typeof agent !== "string") continue;
      addAgentTask(byAgent, agent, taskId);
    }
  }
  for (const log of parsedLogs) {
    const taskId = log.metadata?.task_id;
    if (!taskId) continue;
    addAgentTask(byAgent, log.agent, taskId);
  }

  return [
    `# Agents used — ${project}`,
    "",
    `${byAgent.size} agent(s) appear in this project's record.`,
    "",
    "| Agent | Tasks | Trajectories |",
    "|---|---|---|",
    ...[...byAgent.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([agent, ids]) => {
      const taskIds = [...ids].sort();
      const links = taskIds.slice(0, 6).map((id) => renderedTaskIds.has(id)
        ? `[${id}](trajectories/${trajectoryFileName(id)})`
        : `\`${id}\` (no event trajectory)`);
      return `| \`${agent}\` | ${taskIds.length} | ${links.join(", ")}${taskIds.length > 6 ? ", …" : ""} |`;
    }),
    "",
    "Attribution uses `context.target_agent` where present, falling back to the event",
    "author. Grouping on the author alone credits dispatch events to the bridge rather",
    "than to the worker they were dispatched to.",
    "",
  ].join("\n");
}

export function renderRawSessionsIndex(
  project: string,
  runLogs: readonly string[],
  parsedLogs: readonly RenderedRunLog[],
  tasks: readonly JsonObject[],
  discoveredRunLogCount: number,
  exclusions: RunLogExclusions,
  logsByTask: ReadonlyMap<string, readonly RenderedRunLog[]> = indexRunLogsByTask(tasks, parsedLogs, project),
): string {
  const claimed = new Set<string>();
  for (const logs of logsByTask.values()) {
    for (const log of logs) claimed.add(log.file);
  }
  const parsedLogsByFile = new Map<string, RenderedRunLog>();
  for (const log of parsedLogs) {
    if (!parsedLogsByFile.has(log.file)) parsedLogsByFile.set(log.file, log);
  }
  const sessionRows = runLogs.map((path) => {
    const file = basename(path);
    const parsed = parsedLogsByFile.get(file);
    const bytes = statSync(path).size;
    const format = parsed === undefined ? "unreadable" : parsed.parsed ? "stream-json" : "transcript";
    const calls = parsed?.parsed ? String(parsed.toolCalls.length) : "n/a";
    return `| \`${file}\` | ${parsed?.agent ?? "unparsed"} | \`${parsed?.metadata?.task_id ?? "missing"}\` | ${format} | ${calls} | ${bytes} | ${claimed.has(file) ? "yes" : "**no**"} |`;
  });
  return [
    `# Raw agent sessions — ${project}`,
    "",
    `${runLogs.length} of ${discoveredRunLogCount} discovered session log(s) shipped in \`agent-run-logs/\`.`,
    `${discoveredRunLogCount - runLogs.length} excluded: ${exclusions.missing_metadata} missing metadata, ${exclusions.invalid_metadata} invalid metadata, ${exclusions.other_project} other project, ${exclusions.unreadable} unreadable.`,
    "Excluded session contents are not copied or named in this bundle. Project-verified",
    "sessions are listed below, including sessions no event-side task claims.",
    "",
    "| Session log | Agent | Task | Format | Tool calls | Bytes | Cited by a trajectory |",
    "|---|---|---|---|---|---|---|",
    ...sessionRows,
    "",
    "`stream-json` logs carry each tool call and its result as JSON lines. `transcript`",
    "logs are plain text, so tool calls are not separately addressable — the whole session",
    "is the record. A session marked **no** is real captured work that no task in this",
    "project claims; it is shipped because its embedded project metadata is exact, but the",
    "missing event-side task is left visible.",
    "",
  ].join("\n");
}

export function renderBundleReadme(
  project: string,
  events: readonly RuntimeEvent[],
  runLogs: readonly string[],
  tasks: readonly JsonObject[],
  discoveredRunLogCount: number,
  exclusions: RunLogExclusions,
  unassignedWorkflowEventCount = 0,
): string {
  const lines = [
    `# Agent traces — ${project}`,
    "",
    `Generated ${new Date().toISOString()}.`,
    "",
    "## What is here",
    "",
    "- `runtime-events.jsonl` — the append-only Runtime event log, newest first. One JSON",
    "  object per line. This is the orchestration record: every task transition, dispatch,",
    "  review verdict and piece of evidence, attributed to the agent that produced it.",
    "- `agent-run-logs/` — each worker process's own stdout, one file per dispatch, named",
    "  `<agent>-<start timestamp>-<session suffix>.log`. The first line binds the raw",
    "  bytes to the exact project, task, agent, and worker session used at dispatch.",
    "- `manifest.json` — per-task summary correlating the two: agents involved, review",
    "  verdict, and the ordered timeline.",
    "- `MIGRATION-GAPS.md` — task-scoped events whose preserved context could not be",
    "  joined. Zero rows is the healthy result; non-zero rows are an explicit evidence gap.",
    "",
    "## Scale",
    "",
    `- Events: ${events.length}`,
    `- Agent run logs: ${runLogs.length} shipped of ${discoveredRunLogCount} discovered`,
    `- Excluded run logs: ${Object.values(exclusions).reduce((sum, count) => sum + count, 0)} (contents not copied)`,
    `- Tasks: ${tasks.length}`,
    `- Unassigned task-scoped events: ${unassignedWorkflowEventCount}`,
    "",
    "## How to read it",
    "",
    "Start at `manifest.json`. Each task lists the agents that touched it and an ordered",
    "timeline. A run log appears only when its first-line metadata names this project;",
    "legacy logs and logs for other projects are excluded rather than guessed. To see how",
    "one agent did its work, open the matching file in",
    "`agent-run-logs/`. Claude Code workers emit newline-delimited JSON (`stream-json`):",
    "each line is a system, assistant, tool-call, tool-result or result event. Codex",
    "workers emit their session transcript as text.",
    "",
  ];
  return lines.join("\n");
}
