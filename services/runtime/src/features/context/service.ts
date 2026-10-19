import type {
  EventListFilters,
  StorageAdapter,
} from "../../adapters/storage/contract.js";
import { readOptionalString } from "@datacore/lifecycle-vocabulary";
import { ConfigurationError } from "../../platform/errors/index.js";
import { normalizeBoundedInteger, resolveProjectScope, type ProjectScope } from "../shared/query.js";
import type {
  EventContext,
  StoredEvent,
} from "../../platform/events/envelope.js";
import {
  ACTIVITY_EVENT_TYPES,
  TASK_EVENT_TYPES,
} from "../../platform/events/types.js";

import {
  WARM_START_BUDGET_TOKENS_MAX,
  WARM_START_LIMIT_DEFAULT,
  WARM_START_LIMIT_MAX,
} from "../../platform/contracts/bounds.js";
import { CHARS_PER_TOKEN, estimateTokens } from "../../platform/contracts/token-estimate.js";
import {
  filterNonSupersededDecisions,
  toDecisionProjectionInput,
} from "../decisions/supersession.js";
import type { TaskBrief } from "../front-door/task-brief.js";

const TASK_BRIEF_LAYER = "LT";

interface TaskBriefAssembler {
  assemble(input: {
    readonly project?: string;
    readonly taskId: string;
  }): Promise<TaskBrief | null>;
}


interface ContextSection {
  readonly count: number;
  readonly events: readonly StoredEvent[];
  readonly layer: string;
  readonly text: string;
  readonly title: string;
}

interface WarmStartInput {
  readonly agent: string;
  readonly budgetTokens?: number;
  readonly limit?: number;
  readonly project?: string;
  readonly taskId?: string;
}

interface WarmStartSection {
  readonly count: number;
  readonly layer: string;
  readonly title: string;
}

interface WarmStartResponse {
  readonly agent: string;
  readonly assembled_at: string;
  readonly event_count: number;
  readonly layers_dropped: readonly string[];
  readonly layers_included: readonly string[];
  readonly preamble: string;
  readonly project: string;
  readonly sections: readonly WarmStartSection[];
  readonly token_estimate: number;
  readonly task_brief?: TaskBrief | null;
}

function sanitizeLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function readTaskId(context: EventContext | undefined): string | undefined {
  return readOptionalString(context?.task_id);
}

function isCompressedMemoryEvent(event: StoredEvent): boolean {
  const memoryKind = event.context?.memory_kind;
  const compressionSource = readOptionalString(event.context?.compression_source);

  return (
    event.type === "session_briefing" &&
    memoryKind === "session_briefing" &&
    compressionSource !== undefined
  );
}

function formatEventLine(event: StoredEvent): string {
  const taskId = readTaskId(event.context);
  const taskSuffix = taskId ? ` (${taskId})` : "";
  return `- [${event.timestamp}] ${event.type}${taskSuffix} — ${event.source}: ${sanitizeLine(event.content)}`;
}

function normalizeAgent(agent: string): string {
  const normalizedAgent = readOptionalString(agent);
  if (!normalizedAgent) {
    throw new ConfigurationError('"agent" is required.', 422, {
      parameter: "agent",
    });
  }

  return normalizedAgent;
}

function normalizeLimit(value: number | undefined): number {
  return normalizeBoundedInteger(value, {
    defaultValue: WARM_START_LIMIT_DEFAULT,
    maxValue: WARM_START_LIMIT_MAX,
    parameter: "limit",
  });
}

/**
 * The caller's token budget, or `undefined` for "no cap".
 *
 * There used to be a 1200-token default. `limit` already bounds the brief -- five
 * events per layer -- so the budget was a second cap on an already-bounded
 * result, and when it bit it did not trim, it DELETED whole layers. A project
 * with an ordinary amount of history needs about 3000 tokens, so the default
 * dropped every layer and returned `event_count: 0`, which is indistinguishable
 * from an empty project. warm_start is what an agent calls to orient at session
 * start: it began blind while the call reported success.
 *
 * A caller who wants a cap still passes one and it is enforced exactly as before.
 * A caller who does not gets what `limit` already decided they should get.
 */
function normalizeBudgetTokens(value: number | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  return normalizeBoundedInteger(value, {
    defaultValue: WARM_START_BUDGET_TOKENS_MAX,
    maxValue: WARM_START_BUDGET_TOKENS_MAX,
    parameter: "budget_tokens",
  });
}


function sortByTimestampDescending(events: readonly StoredEvent[]): StoredEvent[] {
  return [...events].sort((left, right) =>
    right.timestamp.localeCompare(left.timestamp),
  );
}

function createSection(
  layer: string,
  title: string,
  events: readonly StoredEvent[],
): ContextSection | null {
  if (events.length === 0) {
    return null;
  }

  return {
    count: events.length,
    events,
    layer,
    text: [`## ${title}`, ...events.map(formatEventLine)].join("\n"),
    title,
  };
}

function normalizeTaskId(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new ConfigurationError('"task_id" must be a non-empty string.', 422, {
      parameter: "task_id",
    });
  }
  return trimmed;
}

export class ContextService {
  constructor(
    private readonly eventStore: StorageAdapter,
    private readonly taskBriefAssembler?: TaskBriefAssembler,
  ) {}

  private async listEvents(filters: EventListFilters): Promise<StoredEvent[]> {
    return this.eventStore.listRecent(filters);
  }

  private async collectByTypes(
    projects: readonly string[] | null,
    types: readonly string[],
    limit: number,
  ): Promise<StoredEvent[]> {
    const resultSets = await Promise.all(
      types.map((type) =>
        this.listEvents({
          limit,
          projects,
          type,
        }),
      ),
    );

    return sortByTimestampDescending(resultSets.flat()).slice(0, limit);
  }

  async assembleWarmStart(input: WarmStartInput): Promise<WarmStartResponse> {
    const assembledAt = new Date().toISOString();
    const agent = normalizeAgent(input.agent);
    const projectScope = resolveProjectScope(input.project);
    const limit = normalizeLimit(input.limit);
    const budgetTokens = normalizeBudgetTokens(input.budgetTokens);
    const taskId = normalizeTaskId(input.taskId);
    const taskBrief = taskId
      ? (await this.taskBriefAssembler?.assemble({
          project: projectScope.projects?.[0],
          taskId,
        })) ?? null
      : undefined;

    const [
      agentHistory,
      decisions,
      lessons,
      taskActivity,
      compressedMemory,
      sharedActivity,
    ] = await Promise.all([
        this.listEvents({
          limit,
          projects: projectScope.projects,
          source: agent,
        }),
        this.listEvents({
          limit: WARM_START_LIMIT_MAX,
          projects: projectScope.projects,
          type: "decision",
        }).then((events) => {
          const effectiveIds = new Set(
            filterNonSupersededDecisions(
              events.map((event) =>
                toDecisionProjectionInput(event.eventId, event.context),
              ),
            ).map((record) => record.eventId),
          );

          return events
            .filter((event) => effectiveIds.has(event.eventId))
            .slice(0, limit);
        }),
        this.listEvents({
          limit,
          projects: projectScope.projects,
          type: "lesson",
        }),
        this.collectByTypes(projectScope.projects, TASK_EVENT_TYPES, limit),
        this.listEvents({
          limit: WARM_START_LIMIT_MAX,
          projects: projectScope.projects,
          type: "session_briefing",
        }).then((events) =>
          events.filter(isCompressedMemoryEvent).slice(0, limit),
        ),
        this.collectByTypes(projectScope.projects, ACTIVITY_EVENT_TYPES, limit).then(
          (events) => events.filter((event) => !isCompressedMemoryEvent(event)),
        ),
      ]);

    const sections: ContextSection[] = [
      {
        count: 0,
        events: [],
        layer: "L0",
        text: [
          `# Warm-start context for ${agent}`,
          `Project scope: ${projectScope.label}`,
          `Assembled at: ${assembledAt}`,
          "",
          "Use the sections below as recent prior-work context for this session.",
        ].join("\n"),
        title: "Session identity",
      },
    ];

    const optionalSections = [
      createSection("L1", "Recent history from this agent", agentHistory),
      createSection("L2", "Recent decisions", decisions),
      createSection("L3", "Recent lessons", lessons),
      createSection("L4", "Recent task activity", taskActivity),
      createSection("L5", "Recent compressed memory", compressedMemory),
      createSection("L6", "Recent shared activity", sharedActivity),
    ].filter((section): section is ContextSection => section !== null);

    if (optionalSections.length === 0) {
      sections.push({
        count: 0,
        events: [],
        layer: "L1",
        text: "## No prior context found\n- No stored events matched this project scope yet.",
        title: "No prior context found",
      });
    } else {
      sections.push(...optionalSections);
    }

    if (taskBrief) {
      sections.push({
        count: 1,
        events: [],
        layer: TASK_BRIEF_LAYER,
        text: [
          `## Task brief: ${taskBrief.task_id}`,
          `- summary: ${taskBrief.summary}`,
          `- phase: ${taskBrief.phase ?? "(none)"}`,
          `- status: ${taskBrief.status ?? "(none)"}`,
          `- assigned_to: ${taskBrief.assigned_to ?? "(none)"}`,
          taskBrief.dependencies.length > 0
            ? `- dependencies: ${taskBrief.dependencies.join(", ")}`
            : "- dependencies: (none)",
          taskBrief.evidence_missing.length > 0
            ? `- evidence_missing: ${taskBrief.evidence_missing.join(", ")}`
            : "- evidence_missing: (none)",
          taskBrief.latest_blocker
            ? `- latest_blocker: ${taskBrief.latest_blocker.category} — ${taskBrief.latest_blocker.reason}`
            : "- latest_blocker: (none)",
          `- brief_event_id: ${taskBrief.brief_event_id}`,
        ].join("\n"),
        title: `Task brief (${taskBrief.task_id})`,
      });
    }

    const layersDropped: string[] = [];
    const maxChars = budgetTokens === undefined ? undefined : budgetTokens * CHARS_PER_TOKEN;
    // LT (task brief) is highest priority, dropped last. Order matches
    // ADR 0022's intent: drop project-shared activity first, then agent-
    // specific layers, then the task brief if budget is still exceeded.
    const dropOrder = ["L6", "L5", "L4", "L3", "L2", "L1", TASK_BRIEF_LAYER];
    const includedSections = [...sections];

    let preamble = includedSections.map((section) => section.text).join("\n\n");

    for (const layer of maxChars === undefined ? [] : dropOrder) {
      if (preamble.length <= maxChars!) {
        break;
      }

      const index = includedSections.findIndex((section) => section.layer === layer);
      if (index === -1) {
        continue;
      }

      includedSections.splice(index, 1);
      layersDropped.push(layer);
      preamble = includedSections.map((section) => section.text).join("\n\n");
    }

    if (maxChars !== undefined && preamble.length > maxChars) {
      preamble =
        `${preamble.slice(0, Math.max(0, maxChars! - 48)).trimEnd()}\n\n[truncated to fit budget]`;
    }

    const uniqueEventIds = new Set<string>();
    for (const section of includedSections) {
      for (const event of section.events) {
        uniqueEventIds.add(event.eventId);
      }
    }

    return {
      agent,
      assembled_at: assembledAt,
      event_count: uniqueEventIds.size,
      layers_dropped: layersDropped,
      layers_included: includedSections.map((section) => section.layer),
      preamble,
      project: projectScope.label,
      sections: includedSections.map((section) => ({
        count: section.count,
        layer: section.layer,
        title: section.title,
      })),
      token_estimate: estimateTokens(preamble),
      // task_brief is included whenever the caller asked for a task scope.
      // null distinguishes "task did not exist / unreadable" from "caller
      // never asked" (field omitted). The structured brief is always
      // returned when task_id is set, even if the LT preamble section
      // was dropped under budget pressure.
      ...(taskId !== undefined ? { task_brief: taskBrief ?? null } : {}),
    };
  }
}
