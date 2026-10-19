import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { compactRunId, utcNow } from "../time.ts";
import { stringOrEmpty } from "../strings.ts";
import { type JsonObject, writeJson } from "../json.ts";

interface DiagnosticEvent extends JsonObject {
  readonly command?: unknown;
  readonly gate?: unknown;
  readonly log?: unknown;
  readonly message?: unknown;
  readonly severity?: unknown;
  readonly status?: unknown;
}

interface DiagnosticSummary extends JsonObject {
  readonly verdict?: unknown;
  readonly counts?: unknown;
  readonly failures?: unknown;
}

interface DiagnosticTaskDraft {
  readonly acceptance_criteria: readonly string[];
  readonly evidence: JsonObject;
  readonly gate: string;
  readonly owner_hint: string;
  readonly severity: string;
  readonly status: "created";
  readonly summary: string;
  readonly task_id_hint: string;
  readonly title: string;
}

export interface TaskDraftProfile {
  acceptanceCriteria(event: DiagnosticEvent, gate: string): readonly string[];
  readonly emptyMessage: string;
  evidence(event: DiagnosticEvent): JsonObject;
  readonly idPrefix: string;
  summary(event: DiagnosticEvent, gate: string, severity: string): string;
  title(gate: string): string;
  readonly verdictLabel: string;
}

const ownerHints: readonly [RegExp, string][] = [
  [/runtime/i, "runtime"],
  [/coordinator/i, "coordinator"],
  [/gateway/i, "gateway"],
  [/\bdocs?\b|documentation/i, "docs"],
  [/local edition|bundle|package/i, "packaging"],
  [/client|mcp|docker|image|artifact|symlink|env|secret|path|workspace/i, "platform-root"],
];

function slugTaskIdSegment(value: string): string {
  const normalized = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return normalized || "gate";
}

function ownerForEvent(event: Pick<DiagnosticEvent, "command" | "gate" | "log">): string {
  const haystack = [event.gate, event.command, event.log].map(stringOrEmpty).join(" ");
  for (const [pattern, owner] of ownerHints) {
    if (pattern.test(haystack)) {
      return owner;
    }
  }
  return "platform-root";
}

function createTaskDraft(event: DiagnosticEvent, index: number, runId: string, profile: TaskDraftProfile): DiagnosticTaskDraft {
  const gate = String(event.gate ?? "unknown gate");
  const severity = String(event.severity ?? "blocked");
  return {
    acceptance_criteria: profile.acceptanceCriteria(event, gate),
    evidence: profile.evidence(event),
    gate,
    owner_hint: ownerForEvent(event),
    severity,
    status: "created",
    summary: profile.summary(event, gate, severity),
    task_id_hint: `${profile.idPrefix}-${runId}-${String(index).padStart(2, "0")}-${slugTaskIdSegment(gate)}`,
    title: profile.title(gate),
  };
}

export function createTaskDrafts(events: readonly DiagnosticEvent[], profile: TaskDraftProfile, runId = compactRunId()): DiagnosticTaskDraft[] {
  const drafts: DiagnosticTaskDraft[] = [];
  for (const event of events) {
    if (event.status === "fail") drafts.push(createTaskDraft(event, drafts.length + 1, runId, profile));
  }
  return drafts;
}

function renderTaskDraftMarkdown(summary: DiagnosticSummary, drafts: readonly DiagnosticTaskDraft[], profile: TaskDraftProfile): string {
  const lines = [
    `# ${profile.verdictLabel} Task Drafts`,
    "",
    `Generated: ${utcNow()}`,
    `${profile.verdictLabel} verdict: \`${String(summary.verdict ?? "unknown")}\``,
    `Draft count: ${drafts.length}`,
    "",
  ];

  if (drafts.length === 0) {
    lines.push(profile.emptyMessage, "");
  } else {
    for (const draft of drafts) {
      lines.push(
        `## ${draft.task_id_hint}`,
        "",
        `**Title:** ${draft.title}`,
        `**Owner hint:** \`${draft.owner_hint}\``,
        `**Severity:** \`${draft.severity}\``,
        "",
        draft.summary,
        "",
        "### Acceptance Criteria",
        "",
        ...draft.acceptance_criteria.map((criterion) => `- ${criterion}`),
        "",
        "### Evidence",
        "",
      );
      if (typeof draft.evidence.command === "string") lines.push(`- Command: \`${draft.evidence.command}\``);
      if (typeof draft.evidence.log === "string") lines.push(`- Log: \`${draft.evidence.log}\``);
      if (typeof draft.evidence.gate === "string") lines.push(`- Gate: \`${draft.evidence.gate}\``);
      if (typeof draft.evidence.message === "string") lines.push(`- Message: \`${draft.evidence.message}\``);
      lines.push("");
    }
  }

  return lines.join("\n");
}

export function writeTaskDraftFiles(options: {
  readonly jsonPath: string;
  readonly markdownPath: string;
  readonly profile: TaskDraftProfile;
  readonly summary: DiagnosticSummary;
  readonly tasks: readonly DiagnosticTaskDraft[];
}): void {
  mkdirSync(dirname(options.markdownPath), { recursive: true });
  writeJson(options.jsonPath, { summary: options.summary, tasks: options.tasks });
  writeFileSync(options.markdownPath, renderTaskDraftMarkdown(options.summary, options.tasks, options.profile), "utf8");
}
