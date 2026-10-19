/**
 * Runtime-owned task brief assembly (ADR 0022).
 *
 * Composes a structured per-task brief from authoritative Runtime state.
 * Consumed by `warm_start` when an `agent` calls it with a `task_id`,
 * giving front-door agents and dispatched workers a single Runtime-owned
 * artifact rather than re-deriving the same context from event-log scans.
 *
 * Phase A populated fields from existing services. ADR 0023 (decision
 * supersession) now filters `controlling_decisions` to non-superseded
 * rows with resolved `decision_status` values. The `worker_session`
 * field surfaces the most recent `worker_session` event for the task,
 * via the same projection `get_task_team_state` consumers already use,
 * so callers know whether a resumable session exists for the task and
 * what state it is in. `linked_ledger_items` surfaces planning-ledger
 * items (ADR 0020) whose item-level `linkedTaskIds` or top-level link
 * events reference this task, so workers know which open plan steps
 * are watching the task without having to re-scan ledger events.
 */

import type { FactsService } from "../facts/service.js";
import {
  summarizeTaskEvidenceCoverage,
  toWorkspaceIntentContext,
} from "@datacore/lifecycle-vocabulary";
import {
  resolveDecisionStatus,
  toDecisionProjectionInput,
} from "../decisions/supersession.js";
import { LIMIT_DEFAULT } from "../../platform/contracts/bounds.js";
import type { PlanningLedgersService } from "../planning-ledgers/service.js";
import type {
  PlanningLedgerLinkView,
} from "../planning-ledgers/projection-links.js";
import type { PlanningLedgerView } from "../planning-ledgers/projection.js";
import type {
  PlanningLedgerItemView,
} from "../planning-ledgers/projection-view.js";
import type { TasksService } from "../tasks/service.js";
import type { TaskView, TaskTeamState } from "../tasks/types.js";
import type { WorkersService } from "../workers/service.js";
import type {
  ListWorkerSessionsResult,
  WorkerSessionsService,
} from "../workers/sessions.js";

interface TaskBriefDecisionView {
  readonly event_id: string;
  readonly source: string;
  readonly summary: string;
  readonly timestamp: string;
  readonly status: string;
}

interface TaskBriefAction {
  readonly action: string;
  readonly source: string;
  readonly timestamp: string;
  readonly event_id: string;
}

interface TaskBriefBlocker {
  readonly category: string;
  readonly reason: string;
  readonly escalation_reason?: string;
  readonly missing_evidence?: readonly string[];
  readonly related_task_id?: string;
}

interface TaskBriefLease {
  readonly lease_id: string;
  readonly claimant_agent_id: string;
  readonly expires_at: string;
}

interface TaskBriefWorkerSession {
  readonly event_id: string;
  readonly external_session_id?: string;
  readonly tool?: string;
  readonly state?: string;
  readonly resume_supported?: boolean;
}

/**
 * One entry in the brief's `linked_ledger_items` array. `link_type` is
 * set when the reference came from a top-level `ledger_link` event
 * (`"task" | "rework_task"`); it is omitted when the reference came
 * from an item snapshot's `linkedTaskIds` set. The public JSON shape
 * (per `contracts/mcp/warm_start.json`) is `items: { type: "object" }`
 * — this typed interface narrows that for callers in TS while staying
 * compatible with the published schema.
 */
interface TaskBriefLinkedLedgerItem {
  readonly ledger_id: string;
  readonly item_id: string;
  readonly summary: string;
  readonly status: PlanningLedgerItemView["status"];
  readonly revision: number;
  readonly link_type?: PlanningLedgerLinkView["linkType"];
}

export interface TaskBrief {
  readonly task_id: string;
  readonly project: string;
  readonly summary: string;
  readonly phase: string | null;
  readonly status: string | null;
  readonly assigned_to: string | null;
  readonly task_type: string | null;
  readonly dependencies: readonly string[];
  readonly required_evidence: readonly string[];
  readonly evidence_present: readonly string[];
  readonly evidence_missing: readonly string[];
  readonly workspace_intent: Record<string, unknown> | null;
  readonly acceptance_criteria: readonly string[];
  readonly latest_blocker: TaskBriefBlocker | null;
  readonly latest_actions: readonly TaskBriefAction[];
  readonly controlling_decisions: readonly TaskBriefDecisionView[];
  readonly linked_ledger_items: readonly TaskBriefLinkedLedgerItem[];
  readonly current_lease: TaskBriefLease | null;
  readonly worker_session: TaskBriefWorkerSession | null;
  readonly brief_event_id: string;
  readonly assembled_at: string;
}

interface AssembleTaskBriefInput {
  readonly project?: string;
  readonly taskId: string;
}

const ACTION_EVENT_TYPES = new Set([
  "task_action_request",
  "task_review_verdict",
  "coordination_dispatched",
  "coordination_escalated",
]);

const LATEST_ACTION_LIMIT = 5;

function nullable(value: string | undefined): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function workspaceIntentToBriefShape(
  task: TaskView,
): Record<string, unknown> | null {
  const intent = task.workspaceIntent;
  if (!intent) {
    return null;
  }
  return toWorkspaceIntentContext({
    ...intent,
    forbiddenPaths: intent.forbiddenPaths?.length ? intent.forbiddenPaths : undefined,
  });
}

function pickLatestActions(task: TaskView): readonly TaskBriefAction[] {
  const actions: TaskBriefAction[] = [];
  for (const event of task.events) {
    if (!ACTION_EVENT_TYPES.has(event.type)) continue;
    const action =
      typeof event.context?.action === "string"
        ? event.context.action
        : event.type;
    actions.push({
      action,
      event_id: event.eventId,
      source: event.source,
      timestamp: event.timestamp,
    });
  }
  return actions
    .slice()
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    .slice(0, LATEST_ACTION_LIMIT);
}

function pickLatestBlocker(teamState: TaskTeamState): TaskBriefBlocker | null {
  const blockers = teamState.lifecycleReadiness.blockers;
  if (!blockers || blockers.length === 0) {
    return null;
  }
  const head = blockers[0];
  if (!head) return null;
  const out: TaskBriefBlocker = {
    category: head.category,
    reason: head.reason,
    ...(head.escalationReason ? { escalation_reason: head.escalationReason } : {}),
    ...(head.missingEvidence ? { missing_evidence: head.missingEvidence } : {}),
    ...(head.relatedTaskId ? { related_task_id: head.relatedTaskId } : {}),
  };
  return out;
}

function pickCurrentLease(teamState: TaskTeamState): TaskBriefLease | null {
  const lease = teamState.lease;
  if (!lease) return null;
  return {
    claimant_agent_id: lease.claimantAgentId,
    expires_at: lease.expiresAt,
    lease_id: lease.leaseId,
  };
}

function pickBriefEventId(task: TaskView): string {
  if (task.events.length === 0) {
    // getTask should never return an empty event list (there is always at
    // least the task creation event), but defensively use a stable
    // sentinel rather than throwing — the brief's primary value is its
    // structured fields, not the event-id handle alone.
    return `synthetic:no-events:${task.taskId}`;
  }
  // events are stored newest-first or oldest-first depending on the
  // adapter. Compute the latest by timestamp to be transport-independent.
  let latest = task.events[0]!;
  for (let i = 1; i < task.events.length; i += 1) {
    const candidate = task.events[i]!;
    if (candidate.timestamp.localeCompare(latest.timestamp) > 0) {
      latest = candidate;
    }
  }
  return latest.eventId;
}

/**
 * Map a worker-session projection row into the brief's `worker_session`
 * shape. The projection (services/runtime/src/features/workers/sessions.ts)
 * already dedups by (project, owner_agent, tool) and applies the state
 * filter to the latest view, so callers see whichever session is
 * currently most representative for the task.
 */
function mapWorkerSessionToBriefShape(
  session: ListWorkerSessionsResult["sessions"][number],
): TaskBriefWorkerSession {
  return {
    event_id: session.eventId,
    external_session_id: session.externalSessionId,
    resume_supported: session.resumeSupported,
    state: session.state,
    tool: session.tool,
  };
}

/**
 * Internal helper: collect ledger items that link this task. Items can
 * be referenced two ways:
 *
 *  (1) An item snapshot whose `linkedTaskIds` set contains the task id
 *      (set via item-level fields on a `ledger_create` or `ledger_revise`).
 *  (2) A top-level `ledger_link` event with `link_type` of `task` or
 *      `rework_task` whose `target_id` equals the task id.
 *
 * Both are deduped by `(ledger_id, item_id)` — when the same item shows
 * up via both paths, the explicit link wins so callers see the link
 * type. Returned entries are sorted by `(ledger_id, item_id)` so each
 * ledger's contribution is deterministic; the caller flat-maps across
 * ledgers and sorts the combined result.
 */
function collectBriefLinkedLedgerItemsFromLedger(
  ledger: PlanningLedgerView,
  taskId: string,
): readonly TaskBriefLinkedLedgerItem[] {
  const byKey = new Map<string, TaskBriefLinkedLedgerItem>();

  // (1) item snapshot back-references.
  for (const item of ledger.items) {
    if (!item.linkedTaskIds.includes(taskId)) {
      continue;
    }
    byKey.set(`${ledger.ledgerId}:${item.itemId}`, {
      item_id: item.itemId,
      ledger_id: ledger.ledgerId,
      revision: item.revision,
      status: item.status,
      summary: item.summary,
    });
  }

  // (2) explicit link events; overwrite the item-snapshot entry so the
  // explicit `link_type` survives.
  for (const link of ledger.links) {
    if (link.targetId !== taskId) {
      continue;
    }
    if (link.linkType !== "task" && link.linkType !== "rework_task") {
      continue;
    }
    const item = ledger.items.find((candidate) => candidate.itemId === link.itemId);
    if (!item) {
      continue;
    }
    byKey.set(`${ledger.ledgerId}:${link.itemId}`, {
      item_id: link.itemId,
      ledger_id: ledger.ledgerId,
      link_type: link.linkType,
      revision: item.revision,
      status: item.status,
      summary: item.summary,
    });
  }

  return [...byKey.values()].sort((left, right) => {
    const byLedger = left.ledger_id.localeCompare(right.ledger_id);
    return byLedger !== 0 ? byLedger : left.item_id.localeCompare(right.item_id);
  });
}

export class TaskBriefService {
  constructor(
    private readonly tasksService: Pick<TasksService, "getTask" | "getTaskTeamState">,
    private readonly factsService: Pick<FactsService, "listFacts">,
    private readonly workersService: WorkersService,
    private readonly workerSessionsService: Pick<
      WorkerSessionsService,
      "listWorkerSessions"
    >,
    private readonly planningLedgersService: Pick<
      PlanningLedgersService,
      "listPlanningLedgers"
    >,
  ) {}

  async assemble(input: AssembleTaskBriefInput): Promise<TaskBrief | null> {
    let task: TaskView;
    try {
      task = await this.tasksService.getTask(input.taskId, input.project);
    } catch {
      // Task does not exist or is not accessible to this caller. The
      // ADR commits to returning `task_brief: null` rather than failing
      // the whole warm_start call.
      return null;
    }

    let teamState: TaskTeamState | undefined;
    try {
      teamState = await this.tasksService.getTaskTeamState(
        { project: task.project, taskId: task.taskId },
        this.workersService,
      );
    } catch {
      teamState = undefined;
    }

    const decisions = await this.collectControllingDecisions(task);
    const workerSession = await this.collectLatestWorkerSession(task);
    const linkedLedgerItems = await this.collectLinkedLedgerItems(task);

    const required = task.requiredEvidence ?? [];
    const present = task.evidence ?? [];

    return {
      acceptance_criteria: [],
      assembled_at: new Date().toISOString(),
      assigned_to: nullable(task.assignedTo),
      brief_event_id: pickBriefEventId(task),
      controlling_decisions: decisions,
      current_lease: teamState ? pickCurrentLease(teamState) : null,
      dependencies: task.dependsOn,
      evidence_missing: summarizeTaskEvidenceCoverage(required, present).missing,
      evidence_present: present,
      latest_actions: pickLatestActions(task),
      latest_blocker: teamState ? pickLatestBlocker(teamState) : null,
      linked_ledger_items: linkedLedgerItems,
      phase: nullable(task.phase),
      project: task.project,
      required_evidence: required,
      status: nullable(task.status),
      summary: task.summary,
      task_id: task.taskId,
      task_type: nullable(task.taskType),
      worker_session: workerSession,
      workspace_intent: workspaceIntentToBriefShape(task),
    };
  }

  private async collectControllingDecisions(
    task: TaskView,
  ): Promise<readonly TaskBriefDecisionView[]> {
    try {
      const facts = await this.factsService.listFacts({
        limit: 20,
        project: task.project,
        type: "decision",
      });
      const projectionInputs = facts.results.map((fact) =>
        toDecisionProjectionInput(fact.factId, fact.context),
      );

      return facts.results.map((fact) => ({
        event_id: fact.factId,
        source: fact.source,
        status: resolveDecisionStatus(projectionInputs, fact.factId),
        summary: fact.summary,
        timestamp: fact.timestamp,
      }));
    } catch {
      return [];
    }
  }

  /**
   * Read the most-recent `worker_session` event scoped to this task via
   * the same projection consumers of `get_task_team_state` would see.
   * Returns `null` when no session exists or when the projection read
   * fails — the brief degrades gracefully and never breaks warm_start
   * just because session state is unreadable.
   */
  private async collectLatestWorkerSession(
    task: TaskView,
  ): Promise<TaskBriefWorkerSession | null> {
    try {
      const result = await this.workerSessionsService.listWorkerSessions({
        limit: 1,
        project: task.project,
        taskId: task.taskId,
      });
      const latest = result.sessions[0];
      return latest ? mapWorkerSessionToBriefShape(latest) : null;
    } catch {
      return null;
    }
  }

  /**
   * Read planning-ledger items (ADR 0020) that reference this task and
   * flatten them into the brief's `linked_ledger_items` array. Uses the
   * `linked_task_id` filter on `listPlanningLedgers` so the projection
   * returns only ledgers whose own `linkedTaskIds` aggregate includes
   * the task; the per-ledger collector then walks items and explicit
   * link events to produce the per-item rows callers actually need.
   * Returns `[]` when no ledger references the task or when the
   * projection read fails — the brief degrades gracefully and never
   * breaks warm_start just because ledger state is unreadable.
   */
  private async collectLinkedLedgerItems(
    task: TaskView,
  ): Promise<readonly TaskBriefLinkedLedgerItem[]> {
    try {
      const result = await this.planningLedgersService.listPlanningLedgers({
        limit: LIMIT_DEFAULT,
        linkedTaskId: task.taskId,
        project: task.project,
      });
      // Sort the collected result by (ledger_id, item_id). The
      // per-ledger collector sorts within a single ledger, but the
      // PlanningLedgersService returns ledgers newest-first (by
      // updatedAt), so without a top-level sort, two ledgers that share
      // an updatedAt would appear in projection-tiebreaker order
      // instead of an order callers can rely on. Workers reading the
      // brief care about which items reference their task, not which
      // ledger updated last; the deterministic key keeps the surface
      // stable across runs.
      const linkedItems: TaskBriefLinkedLedgerItem[] = [];
      for (const ledger of result.ledgers) {
        for (const item of collectBriefLinkedLedgerItemsFromLedger(ledger, task.taskId)) {
          linkedItems.push(item);
        }
      }
      return linkedItems.sort((left, right) => {
        const byLedger = left.ledger_id.localeCompare(right.ledger_id);
        return byLedger !== 0 ? byLedger : left.item_id.localeCompare(right.item_id);
      });
    } catch {
      return [];
    }
  }
}
