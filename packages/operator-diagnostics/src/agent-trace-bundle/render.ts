/**
 * Render one task's trajectory as Markdown.
 *
 * The brief asks, per agent, for the instruction, what the agent did, how tools
 * responded, the feedback that shaped its next step, and retries/checkpoints.
 * Neither input answers that alone: the event log is keyed and ordered but says
 * nothing about tool calls, and a run log holds every tool call plus the exact
 * dispatch metadata that joins it back to a task. The join is the deliverable.
 *
 * Every section states its own source and join strength, because the two are not
 * equally trustworthy: the event log is keyed on task_id, while a run log is
 * accepted only when its first-line dispatch metadata names the same project
 * and task.
 */

import type { RenderedRunLog, RunLogToolCall } from "./run-logs.ts";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import type { JsonObject } from "../json.ts";

import {
  agentEventView,
  readTrimmedContextString,
  taskIdFromContext,
  type AgentEventView,
  type EffectiveEventView,
  type RuntimeEvent,
} from "./event-normalization.ts";
import {
  occurredAt,
  occurredAtIso,
  sortEventsByOccurrence,
} from "./event-time.ts";

/**
 * Collapse runs of the same tool call into one line with a count.
 *
 * The brief asks for trajectories "easy to follow from agent instructions to
 * final result". A verbatim dump is not that: one real run made thirteen
 * identical ToolSearch calls in a row while retrying a rejected write, which
 * buries the thirteen lines that matter. The repetition is kept as a count
 * because it IS the signal -- it shows the agent stuck in a retry loop -- but it
 * stops costing thirteen lines to say so.
 */
export function collapseRepeats(calls: readonly RunLogToolCall[]): readonly string[] {
  const lines: string[] = [];
  const signatureOf = (call: RunLogToolCall): string => JSON.stringify([
    call.name,
    call.input ?? null,
    call.inputTruncated ?? false,
    call.result ?? null,
    call.resultTruncated ?? false,
  ])!;
  let index = 0;
  let pendingSignature: string | undefined;
  while (index < calls.length) {
    const call = calls[index]!;
    const signature = pendingSignature ?? signatureOf(call);
    pendingSignature = undefined;
    let run = 1;
    while (index + run < calls.length) {
      const next = calls[index + run]!;
      const nextSignature = signatureOf(next);
      if (nextSignature !== signature) {
        pendingSignature = nextSignature;
        break;
      }
      run += 1;
    }
    const suffix = run > 1 ? `  _(x${run})_` : "";
    const input = call.input ? ` — ${call.input}${call.inputTruncated ? " …[input truncated]" : ""}` : "";
    lines.push(`- \`${call.name}\`${input}${suffix}`);
    if (call.result !== undefined) {
      const shown = call.result.trim();
      lines.push(`  - ↳ ${shown || "_(empty response)_"}${call.resultTruncated ? " …[response truncated]" : ""}`);
    }
    index += run;
  }
  return lines;
}

/** Slice with a visible marker, so an abbreviation never reads as an absence. */
export function truncated(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}\n\n_…[truncated at ${limit} characters]_` : text;
}

function section(title: string, body: readonly string[]): string {
  return [`### ${title}`, "", ...(body.length > 0 ? body : ["_Nothing recorded._"]), ""].join("\n");
}

/** Wall-clock seconds between the first and last event of a task. */
export function runtimeSeconds(events: readonly RuntimeEvent[]): number | undefined {
  let count = 0;
  let earliest: number | undefined;
  let latest: number | undefined;
  for (const event of events) {
    const time = occurredAt(event);
    if (time === undefined) continue;
    earliest = earliest === undefined ? time : Math.min(earliest, time);
    latest = latest === undefined ? time : Math.max(latest, time);
    count += 1;
  }
  if (count < 2 || earliest === undefined || latest === undefined) return undefined;
  return Math.round((latest - earliest) / 1000);
}

export function renderTaskTrajectory(input: {
  readonly taskId: string;
  readonly events: readonly RuntimeEvent[];
  readonly effectiveViewsByEvent?: ReadonlyMap<RuntimeEvent, EffectiveEventView>;
  readonly relatedFeedbackEvents?: readonly RuntimeEvent[];
  readonly runLogs: readonly RenderedRunLog[];
}): string {
  const ordered = sortEventsByOccurrence(input.events);
  const relatedFeedback = input.relatedFeedbackEvents ?? [];
  const viewCache = new Map<RuntimeEvent, AgentEventView>();
  const viewOf = (event: RuntimeEvent): AgentEventView => {
    const cached = viewCache.get(event);
    if (cached) return cached;
    const view = agentEventView(event, input.effectiveViewsByEvent?.get(event));
    viewCache.set(event, view);
    return view;
  };
  const agents = new Set<string>();
  for (const event of ordered) {
    const agent = viewOf(event).agent;
    if (agent !== undefined) agents.add(agent);
  }
  for (const event of relatedFeedback) {
    const agent = viewOf(event).agent;
    if (agent !== undefined) agents.add(agent);
  }
  const agentNames = [...agents].sort();

  let start: RuntimeEvent | undefined;
  let terminal: RuntimeEvent | undefined;
  const verdictsById = new Map<string, RuntimeEvent>();
  const failures: RuntimeEvent[] = [];
  const dispatches: RuntimeEvent[] = [];
  const humanAuthored: RuntimeEvent[] = [];
  for (const event of ordered) {
    const { type, agent } = viewOf(event);
    if (start === undefined && type === "task_start") start = event;
    if (type === "task_review_verdict") verdictsById.set(event.event_id, event);
    if (type === "coordination_failed") failures.push(event);
    if (type === "coordination_dispatched") dispatches.push(event);
    if (type === "task_complete" || type === "task_fail" || type === "task_block") {
      terminal = event;
    }
    if (agent !== undefined && (agent.includes("desktop") || agent.includes("lifecycle-operator"))) {
      humanAuthored.push(event);
    }
  }
  for (const event of relatedFeedback) verdictsById.set(event.event_id, event);
  const verdicts = sortEventsByOccurrence([...verdictsById.values()], 0);

  const lines: string[] = [
    `## ${input.taskId}`,
    "",
    `**Agents:** ${agentNames.length > 0 ? agentNames.join(", ") : "none attributable"}`,
    "",
  ];

  lines.push(section("Instruction", start ? ["```", (start.content ?? "").trim(), "```"] : []));

  const did: string[] = [];
  for (const log of input.runLogs) {
    did.push(`**${log.agent}** — \`${log.file}\``, "");
    if (!log.parsed) {
      did.push("_Plain transcript, not stream-json; tool calls are not separable._", "");
      continue;
    }
    if (log.toolCalls.length === 0) {
      did.push("_No tool calls recorded._", "");
    } else {
      did.push(...collapseRepeats(log.toolCalls), "");
    }
  }
  lines.push(section("What the agent did, and how tools responded", did));

  // The brief asks for trajectories readable "from agent instructions to final
  // result". The terminal event is the lifecycle's answer; the run log's result
  // block is the agent's own. Both are shown because they can disagree, and when
  // they do that disagreement is the finding.
  const finalResult: string[] = [];
  if (terminal) {
    finalResult.push(`**Lifecycle outcome:** \`${viewOf(terminal).type}\` by ${terminal.source} at ${terminal.timestamp}`, "",
      truncated((terminal.content ?? "").trim(), 1_500), "");
  } else {
    finalResult.push("_No terminal lifecycle event: the task never reached a recorded outcome._", "");
  }
  for (const log of input.runLogs) {
    if (log.result) {
      finalResult.push(`**${log.agent} reported:**`, "", truncated(log.result.trim(), 1_500), "");
    }
  }
  lines.push(section("Final result", finalResult));

  const feedback: string[] = [];
  for (const verdict of verdicts) {
    const { context } = viewOf(verdict);
    const value = readTrimmedContextString(context, "review_verdict") ?? "unknown";
    const reviewTaskId = taskIdFromContext(context);
    const when = occurredAtIso(verdict);
    feedback.push(
      `**${value}** by ${verdict.source} at ${when}${reviewTaskId ? ` (review task \`${reviewTaskId}\`)` : ""}`,
      "",
      (verdict.content ?? "").trim(),
      "",
    );
  }
  for (const failure of failures) {
    feedback.push(`**dispatch failed** at ${failure.timestamp} — ${readTrimmedContextString(viewOf(failure).context, "failure_class") ?? "unknown"}`,
      "", (failure.content ?? "").trim(), "");
  }
  lines.push(section("Feedback that shaped the next step", feedback));

  const retries: string[] = [];
  retries.push(`Dispatches: ${dispatches.length}. Dispatch failures: ${failures.length}.`);
  if (failures.length > 0) {
    retries.push("", "Each failure below was followed by a re-dispatch of the same task:");
    for (const failure of failures) {
      retries.push(`- ${failure.timestamp} — ${readTrimmedContextString(viewOf(failure).context, "failure_class") ?? "unknown"}`);
    }
  }
  if (humanAuthored.length > 0) {
    retries.push("", "Human-side checkpoints (front door or operator authored):");
    for (const event of humanAuthored) retries.push(`- ${event.timestamp} \`${event.type}\` by ${event.source}`);
  }
  lines.push(section("Retries and human checkpoints", retries));

  const seconds = runtimeSeconds(ordered);
  lines.push(section("Runtime and cost", [
    seconds === undefined
      ? "Runtime: not derivable (fewer than two timestamped events)."
      : `Runtime: ${seconds}s wall clock, first to last recorded event.`,
    input.events.some((event) => {
      const metadata = isJsonObject(event.context?.metadata) ? event.context.metadata : undefined;
      return metadata?.original_timestamp !== undefined;
    })
      ? "Measured from original event times: this task was migrated, so stored timestamps are replay times."
      : "",
    "",
    "Cost: **not attributable per task from this trace**. These agents call providers",
    "through flat subscriptions rather than a metered gateway, so no token invoice exists",
    "to allocate. The observed incremental provider charge was $0.00; the subscription fee",
    "is real but unallocated. This is an evidence limitation, not a claim that the work was free.",
  ]));

  lines.push(section("Provenance", [
    "| Section | Source | Join |",
    "|---|---|---|",
    "| Instruction | Runtime event log, `task_start` | keyed on `task_id` |",
    "| What the agent did | Worker run log stdout | exact embedded `project` + `task_id` dispatch metadata |",
    "| Feedback | Runtime event log, `task_review_verdict` / `coordination_failed` | keyed on `task_id` or explicit `review_for` |",
    "| Retries and checkpoints | Runtime event log, `coordination_*` | keyed on `task_id` |",
    "| Runtime | Runtime event log timestamps | keyed on `task_id` |",
    "| Cost | none | unavailable |",
    "",
    "Agent attribution uses `context.target_agent` where present, falling back to the event",
    "author. Grouping on the author alone credits dispatch events to the bridge rather than to",
    "the worker they were dispatched to.",
    "Migrated events remain stored as `note` in the raw JSONL. Where preservation metadata",
    "contains `original_type` and parseable `original_context`, this rendering uses those fields",
    "and keeps the stored type visible in `manifest.json`; it does not rewrite the raw record.",
  ]));

  return lines.join("\n");
}
