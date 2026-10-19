import {
  isPlanningLedgerLinkType,
  isTaskPhase,
  readWorkspaceIntent,
  TASK_PHASE,
  toWorkspaceIntentContext,
  type PlanningLedgerLinkType,
  type TaskPhase,
  type WorkspaceIntent,
} from "@datacore/lifecycle-vocabulary";
import { isJsonObject } from "@datacore/runtime-contracts/json";

import type { MemoryService } from "../memory/service.js";
import type { PlanningLedgersService } from "../planning-ledgers/service.js";
import type { TasksService } from "../tasks/service.js";
import { toApiTaskTeamState } from "../tasks/serializers.js";
import type { ApiResponseMode } from "../tasks/serializers.js";
import type { WorkersService } from "../workers/service.js";
import { ConfigurationError, PermanentError } from "../../platform/errors/index.js";
import type { EventContext } from "../../platform/events/envelope.js";
import type { AuthenticatedRequestIdentity } from "../../platform/identity/index.js";
import { toApiEnvelope } from "../memory/handlers.js";

interface CreateTaskFromPlanningLedgerInput {
  readonly assignedTo?: string;
  readonly content?: string;
  readonly decisionRef?: string;
  readonly dependsOn?: readonly string[];
  readonly evidence?: readonly string[];
  readonly itemId: string;
  readonly ledgerId: string;
  readonly ledgerLinkType?: string;
  readonly parentTaskId?: string;
  readonly phase: string;
  readonly project?: string;
  readonly requiredEvidence?: readonly string[];
  readonly reviewerHint?: string;
  readonly responseMode?: ApiResponseMode;
  readonly reviewFor?: string;
  readonly reworkOf?: string;
  readonly source: string;
  readonly status?: string;
  readonly summary?: string;
  readonly taskId: string;
  readonly taskType?: string;
  readonly workspaceIntent?: WorkspaceIntent | Record<string, unknown>;
}

function readPlanningLedgerLinkType(
  value: string | undefined,
  phase: TaskPhase,
): PlanningLedgerLinkType {
  if (!value) {
    return phase === TASK_PHASE.rework ? "rework_task" : "task";
  }

  if (!isPlanningLedgerLinkType(value) || (value !== "task" && value !== "rework_task")) {
    throw new ConfigurationError(
      '"ledger_link_type" must be either "task" or "rework_task".',
      422,
      {
        parameter: "ledger_link_type",
        value,
      },
    );
  }

  return value;
}

function readTaskPhase(value: string): TaskPhase {
  const normalized = value.trim();
  if (!isTaskPhase(normalized)) {
    throw new ConfigurationError(
      '"phase" must be one of: research, design, decision, implementation, review, rework, close.',
      422,
      {
        parameter: "phase",
        value,
      },
    );
  }

  return normalized;
}

function requireOpenLedgerItem(input: {
  readonly itemId: string;
  readonly ledger: NonNullable<Awaited<ReturnType<PlanningLedgersService["getPlanningLedger"]>>>;
}): NonNullable<Awaited<ReturnType<PlanningLedgersService["getPlanningLedger"]>>>["items"][number] {
  const item = input.ledger.items.find((candidate) => candidate.itemId === input.itemId);
  if (!item) {
    throw new PermanentError("Planning ledger item was not found.", 404, {
      item_id: input.itemId,
      ledger_id: input.ledger.ledgerId,
      project: input.ledger.project,
    });
  }

  if (item.status !== "open") {
    throw new ConfigurationError(
      "Planning ledger item must be open before it can create a Runtime task.",
      422,
      {
        item_id: item.itemId,
        item_status: item.status,
        ledger_id: input.ledger.ledgerId,
      },
    );
  }

  return item;
}

function buildTaskContext(
  input: CreateTaskFromPlanningLedgerInput,
  phase: TaskPhase,
): EventContext {
  const context: EventContext = { phase };
  if (input.parentTaskId) context.parent_task_id = input.parentTaskId;
  if (input.dependsOn && input.dependsOn.length > 0) context.depends_on = [...input.dependsOn];
  if (input.reviewFor) context.review_for = input.reviewFor;
  if (input.reworkOf) context.rework_of = input.reworkOf;
  if (input.decisionRef) context.decision_ref = input.decisionRef;
  // required_evidence carries three distinct caller intents, unlike the
  // array fields above: an explicit empty array is a deliberate opt-out
  // (must persist as []), an explicit non-empty list is authoritative, and
  // an absent value lets prepareTaskStartEvent materialize the
  // implementation-discipline default. Guarding on length here would
  // collapse the [] opt-out back into "absent" and re-trigger that default
  // (the bug that made evidence_required:[] ineffective), so key strictly on
  // presence to match the tasks-service contract in service-context.ts.
  if (input.requiredEvidence !== undefined) {
    context.required_evidence = [...input.requiredEvidence];
  }
  if (input.reviewerHint) {
    // Store under context.metadata.reviewer_hint, not context.reviewer_hint.
    // The task-context schema's additionalProperties:false rejects top-level
    // reviewer_hint; metadata is the documented escape hatch for caller-owned
    // structured fields. The reviewer hint is preserved across reads via
    // actions.ts:reviewerHintFromTask which walks metadata-first then falls
    // back to the legacy top-level key for tasks written before this fix.
    const existingMetadata = isJsonObject(context.metadata)
      ? context.metadata
      : {};
    context.metadata = { ...existingMetadata, reviewer_hint: input.reviewerHint };
  }
  if (input.evidence && input.evidence.length > 0) {
    context.evidence = [...input.evidence];
  }
  if (input.workspaceIntent) {
    const workspaceIntent = readWorkspaceIntent(input.workspaceIntent);
    if (!workspaceIntent) {
      throw new ConfigurationError('"workspace_intent" must declare a valid workspace intent object.', 422, {
        parameter: "workspace_intent",
      });
    }
    context.workspace_intent = toWorkspaceIntentContext(workspaceIntent);
  }
  return context;
}

export class FrontDoorLedgerTasksService {
  constructor(
    private readonly tasksService: TasksService,
    private readonly planningLedgersService: PlanningLedgersService,
    private readonly memoryService: MemoryService,
    private readonly workersService: WorkersService,
  ) {}

  async createTaskFromPlanningLedger(
    input: CreateTaskFromPlanningLedgerInput,
    identity?: AuthenticatedRequestIdentity,
  ): Promise<Record<string, unknown>> {
    const ledger = await this.planningLedgersService.getPlanningLedger({
      ledgerId: input.ledgerId,
      project: input.project,
    });
    if (!ledger) {
      throw new PermanentError("Planning ledger was not found.", 404, {
        ledger_id: input.ledgerId,
        project: input.project,
      });
    }
    if (ledger.status !== "open") {
      throw new ConfigurationError(
        "Planning ledger must be open before it can create a Runtime task.",
        422,
        {
          ledger_id: ledger.ledgerId,
          ledger_status: ledger.status,
          project: ledger.project,
        },
      );
    }

    const item = requireOpenLedgerItem({ itemId: input.itemId, ledger });
    const phase = readTaskPhase(input.phase);
    const linkType = readPlanningLedgerLinkType(input.ledgerLinkType, phase);

    // `content` lands on the ledger_link event, NOT on the task; the task brief
    // comes from `summary`, which silently falls back to the ledger item's own
    // summary when omitted. A caller who passes the brief as `content` therefore
    // gets a task carrying the ledger item's original text, with nothing saying
    // so. On 2026-08-28 that dispatched a rework worker with the round-1
    // creation brief; it rebuilt a finished project and reported success.
    //
    // For a rework, inheriting the original creation brief is never right --
    // that brief describes the work being reworked. Refuse rather than dispatch
    // a worker against instructions nobody wrote for it.
    if (input.reworkOf && input.summary === undefined) {
      throw new ConfigurationError(
        "A rework task requires an explicit summary.",
        422,
        {
          parameter: "summary",
          remediation: {
            action_required:
              `Pass summary describing what to rework. Without it the task inherits ledger item `
              + `${JSON.stringify(item.itemId)}'s summary, which describes the original work rather `
              + "than the rework, and the worker is dispatched against the wrong brief. Note that "
              + "`content` sets the ledger link event's text, not the task brief.",
            remediation_kind: "rework_summary_required",
          },
          rework_of: input.reworkOf,
          task_id: input.taskId,
        },
      );
    }

    const summary = input.summary ?? item.summary;
    const summaryInheritedFromLedgerItem = input.summary === undefined;

    const taskEvent = await this.tasksService.startTask(
      {
        assignedTo: input.assignedTo,
        context: buildTaskContext(input, phase),
        project: ledger.project,
        source: input.source,
        status: input.status,
        summary,
        taskId: input.taskId,
        taskType: input.taskType,
      },
      identity,
    );

    const ledgerRevision = ledger.currentRevision + 1;
    const ledgerLinkEvent = await this.memoryService.appendEvent(
      {
        content:
          input.content ??
          `Linked planning ledger item ${item.itemId} to Runtime task ${input.taskId}.`,
        context: {
          ledger_id: ledger.ledgerId,
          revision: ledgerRevision,
          link: {
            item_id: item.itemId,
            link_type: linkType,
            target_id: input.taskId,
          },
        },
        project: ledger.project,
        source: input.source,
        type: "ledger_link",
      },
      identity,
    );

    const teamState = await this.tasksService.getTaskTeamState(
      {
        project: ledger.project,
        taskId: input.taskId,
      },
      this.workersService,
    );

    return {
      front_door_action: "create_task_from_planning_ledger",
      item_id: item.itemId,
      ledger_id: ledger.ledgerId,
      ledger_link_event: toApiEnvelope(ledgerLinkEvent),
      ledger_link_type: linkType,
      ledger_revision: ledgerRevision,
      task_event: toApiEnvelope(taskEvent),
      task_id: input.taskId,
      // Make the inheritance visible. The caller cannot otherwise tell which
      // brief the worker will be dispatched with.
      task_summary: summary,
      task_summary_inherited_from_ledger_item: summaryInheritedFromLedgerItem,
      task_team_state: toApiTaskTeamState(teamState, input.responseMode),
    };
  }
}
