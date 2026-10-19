import {
  TASK_PHASE,
  type TaskPhase,
  type WorkspaceIntent,
} from "@datacore/lifecycle-vocabulary";
import { errorMessageOrFallback } from "@datacore/workspace-tooling/error-message";

import type { MemoryService } from "../memory/service.js";
import type { AuthenticatedRequestIdentity } from "../../platform/identity/index.js";
import { ConfigurationError, DatacoreError, isDatacoreError } from "../../platform/errors/index.js";
import { toApiEnvelope } from "../memory/handlers.js";
import {
  type ApiResponseMode,
  toApiMinimalTaskEventEnvelope,
} from "../tasks/serializers.js";
import type { FrontDoorLedgerTasksService } from "./ledger-tasks.js";
import type { PlanningLedgersService } from "../planning-ledgers/service.js";

/**
 * Input contract for the `start_lifecycle_work` MCP tool. Composes the
 * planning-ledger create + create_task_from_planning_ledger primitives
 * into a single front-door call.
 *
 * Why this exists: plan §A4 reduces blocker #1 ("Claude must remember
 * 7 MCP calls per task") to "Claude must remember 1 MCP call per task"
 * by collapsing the first three steps of the auto-workflow proof
 * (planning ledger create + ledger item + implementation task creation
 * + ledger link) into one tool. The tool does NOT introduce a new
 * state model or duplicate the planner — it composes existing
 * primitives.
 *
 * Ownership boundaries that A4 preserves (binding from A3 plan
 * revision 9):
 *   - The implementation task is created here; the review task is NOT.
 *     A future `send_to_review` call on the implementation task will
 *     proceed through the existing handoff → caller-seeds-review-task →
 *     Coordinator dispatch path. `reviewer_hint`, when supplied, is
 *     recorded as a context annotation on the implementation task —
 *     not as a pre-spawned review task.
 *   - `evidence_required[]` uses the same key vocabulary that
 *     A2's `missing_required_evidence` readiness gate consumes. Today
 *     the underlying task creation accepts `readonly string[]` and
 *     surfaces them through the readiness gate; if A2 later exposes
 *     a typed evidence-key set, this interface tightens to reference
 *     it directly without breaking the existing call shape.
 *
 * Kept non-exported to match the convention used by sibling front-door
 * services (e.g., FrontDoorLedgerTasksService's CreateTaskFromPlanningLedgerInput):
 * MCP dispatch passes inline object literals that duck-type against
 * the parameter shape, so the interface only needs to be a file-local
 * declaration. The dead-code audit gate would otherwise flag this as
 * an unused export.
 */
interface StartLifecycleWorkInput {
  /** Free-text human description of the outcome the user wants. Becomes
   * the planning ledger's ledger-level content and the implementation
   * item's summary. */
  readonly description: string;
  /** Explicit Runtime project scope. Front doors must choose an existing
   * project or create a new project name deliberately before writes. */
  readonly project: string;
  /** Evidence keys the implementation task must satisfy before close.
   * Forwarded into the implementation task's `required_evidence`
   * context field; the A2 readiness gate then enforces them on close
   * for projects in the gate's allowlist. */
  readonly evidenceRequired?: readonly string[];
  /** Optional worker agent-id the user wants to assign the
   * implementation task to. Falls through to Coordinator's standard
   * worker-selection policy when omitted. */
  readonly assignedTo?: string;
  /** Optional reviewer agent-id hint, recorded as a context
   * annotation on the implementation task. Per A3 ownership rules,
   * this does NOT create a review task or spawn anything. A later
   * `send_to_review` call on the implementation task remains the
   * point at which review-task-creation happens. */
  readonly reviewerHint?: string;
  readonly responseMode?: ApiResponseMode;
  /** The agent ID making the call (front-door identity). Threaded
   * into every event the composed primitives emit, matching the
   * pattern in `ledger-tasks.ts` and `actions.ts`. */
  readonly source: string;
  /** Optional deterministic IDs. If omitted, the service mints fresh
   * UUID-suffix IDs. Test fixtures supply explicit IDs so the
   * resulting events are predictable. */
  readonly ledgerId?: string;
  readonly implementationTaskId?: string;
  /** Optional decision-ref to thread through the implementation
   * task's context; matches `create_task_from_planning_ledger`'s
   * existing parameter. */
  readonly decisionRef?: string;
  readonly taskType?: string;
  readonly workspaceIntent?: WorkspaceIntent | Record<string, unknown>;
}

interface StartLifecycleWorkResult {
  readonly front_door_action: "start_lifecycle_work";
  readonly implementation_task_event: ReturnType<typeof toApiEnvelope> | null;
  readonly implementation_task_id: string;
  readonly ledger_create_event: ReturnType<typeof toApiEnvelope>;
  readonly ledger_id: string;
  readonly ledger_link_event: ReturnType<typeof toApiEnvelope> | null;
  readonly project: string | undefined;
  readonly task_team_state: Record<string, unknown> | null;
}

/**
 * The default implementation item id seeded inside the ledger. Held as
 * a named constant so the value isn't duplicated across the create and
 * the create_task_from_planning_ledger composition step.
 */
const DEFAULT_IMPLEMENTATION_ITEM_ID = "implementation";

const LEDGER_ID_PREFIX = "lifecycle";
const IMPLEMENTATION_TASK_ID_PREFIX = "lifecycle-impl";
const LEDGER_INITIAL_REVISION = 1;
const REVIEWER_HINT_CONTEXT_KEY = "reviewer_hint";
const LEDGER_CREATE_EVENT_TYPE = "ledger_create";
const LEDGER_CLOSE_EVENT_TYPE = "ledger_close";
const LEDGER_STATUS_ABANDONED = "abandoned";
const LEDGER_ITEM_STATUS_ABANDONED = "abandoned";

/**
 * Marks a task-creation failure as having persisted nothing.
 *
 * The refusal thrown by the decision-readiness gate describes the task it was
 * asked to create, including its requested lifecycle status -- and "created" is a
 * legitimate LifecycleStatus enum member, the initial runnable-lane status. So the
 * detail reads as confirmation that the task exists when it says nothing of the
 * kind. In Round 5 that shape led an operator to log a decision against a task id
 * that had never been written, following the refusal's own remediation.
 *
 * This adds an explicit statement of what did and did not survive, without
 * altering the original error class, message or remediation.
 */
function annotateUnpersistedTask(
  error: unknown,
  input: {
    readonly ledgerAbandoned: boolean;
    readonly ledgerId: string;
    readonly taskId: string;
  },
): unknown {
  if (!isDatacoreError(error)) {
    return error;
  }

  const detail = (error.detail ?? {}) as Record<string, unknown>;
  // Returns a new error rather than mutating error.detail, which is readonly on
  // DatacoreError by deliberate design. errorClass, message and status are
  // carried across verbatim, and isDatacoreError is a structural check, so the
  // HTTP and MCP layers map this exactly as they mapped the original.
  return new DatacoreError(error.errorClass, error.message, {
    detail: {
      ...detail,
      implementation_task_persisted: false,
      persistence_note:
        `No task was written. Task "${input.taskId}" was requested but not persisted, so it cannot be linked to or updated. Planning ledger "${input.ledgerId}" ${input.ledgerAbandoned ? "was created and has been abandoned" : "was created and could not be abandoned automatically; close it manually"}.`,
      planning_ledger_abandoned: input.ledgerAbandoned,
      planning_ledger_id: input.ledgerId,
    },
    status: error.status,
  });
}
const LEDGER_ITEM_STATUS_OPEN = "open";
const LEDGER_STATUS_OPEN = "open";

function compactApiEvent(event: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!event) {
    return null;
  }
  const compact: Record<string, unknown> = {
    event_id: event.event_id,
  };
  if (event.project) compact.project = event.project;
  if (event.source) compact.source = event.source;
  if (event.timestamp) compact.timestamp = event.timestamp;
  if (event.type) compact.type = event.type;
  return compact;
}

function mintIdSuffix(): string {
  // Cryptographic randomness is not required here — the suffix only
  // disambiguates ledger/task ids within a project, and the underlying
  // event-id is itself a fresh UUID. Matches the suffix style used by
  // proofs/auto-workflow/run-proof.ts:8.
  return Math.random().toString(36).slice(2, 10);
}

function buildDefaultLedgerId(): string {
  return `${LEDGER_ID_PREFIX}-${mintIdSuffix()}`;
}

function buildDefaultImplementationTaskId(ledgerId: string): string {
  return `${IMPLEMENTATION_TASK_ID_PREFIX}-${ledgerId.slice(LEDGER_ID_PREFIX.length + 1)}`;
}

function validateInput(input: StartLifecycleWorkInput): void {
  if (!input.description || !input.description.trim()) {
    throw new ConfigurationError('"description" is required.', 422, {
      field: "description",
    });
  }
  if (!input.source || !input.source.trim()) {
    throw new ConfigurationError('"source" is required.', 422, {
      field: "source",
    });
  }
  if (!input.project || !input.project.trim()) {
    throw new ConfigurationError('"project" is required.', 422, {
      field: "project",
    });
  }
}

/**
 * Compose the front-door one-shot lifecycle bootstrap.
 *
 * Sequence (matches proofs/auto-workflow/run-proof.ts steps 1-3 exactly):
 *   1. Append a `ledger_create` event with one open implementation item.
 *   2. Delegate to FrontDoorLedgerTasksService.createTaskFromPlanningLedger
 *      to create the implementation task, attach it to the ledger via a
 *      `ledger_link` event, and surface the team state.
 *
 * The implementation phase is fixed to TASK_PHASE.implementation. The
 * reviewer hint is threaded through the underlying task creation via
 * the implementation task's `context.reviewer_hint` annotation so a
 * later `send_to_review` can assign the review task without requiring
 * the worker to repeat the reviewer selection.
 */
export class FrontDoorStartLifecycleWorkService {
  constructor(
    private readonly memoryService: MemoryService,
    private readonly ledgerTasksService: FrontDoorLedgerTasksService,
    // Read-only, and used on one path: discovering the ledger's current revision
    // when compensating a failed task creation. The revision cannot be assumed --
    // see abandonOrphanedLedger.
    private readonly planningLedgersService: PlanningLedgersService,
  ) {}

  /**
   * Closes a ledger whose implementation task was never persisted.
   *
   * This composite is not atomic and cannot be made so by reordering: step two
   * reads and validates the ledger step one writes, so the ledger must exist
   * first. When step two throws -- the decision-readiness gate refusing, or a
   * storage failure partway through -- the ledger stays behind as an open orphan
   * with an unlinked item, which is exactly the state observed in Round 5.
   *
   * The revision is read from the projection rather than assumed. ledger_create
   * wrote revision 1 and createTaskFromPlanningLedger writes ledger_link at
   * revision 2, so the correct abandon revision depends on how far step two got
   * before failing -- and the thrown error does not say. Reading the persisted
   * projection asks ground truth instead of trusting a failure path to report its
   * own partial progress accurately.
   *
   * Best-effort by design: a failure to compensate must not replace the original
   * error, which is the one the caller needs to act on.
   */
  private async abandonOrphanedLedger(input: {
    readonly identity?: AuthenticatedRequestIdentity;
    readonly ledgerId: string;
    readonly project: string;
    readonly reason: string;
    readonly source: string;
  }): Promise<boolean> {
    try {
      const ledger = await this.planningLedgersService.getPlanningLedger({
        ledgerId: input.ledgerId,
        project: input.project,
      });
      if (!ledger) {
        return false;
      }

      await this.memoryService.appendEvent(
        {
          content:
            `Abandoning planning ledger ${input.ledgerId}: its implementation task was not persisted. ${input.reason}`,
          context: {
            ledger_id: input.ledgerId,
            ledger_status: LEDGER_STATUS_ABANDONED,
            items: ledger.items.map((item) => ({
              item_id: item.itemId,
              status: item.status === "done" ? item.status : LEDGER_ITEM_STATUS_ABANDONED,
              summary: item.summary,
            })),
            rationale:
              "start_lifecycle_work could not create the implementation task this ledger exists to track, so the ledger is closed rather than left open with an unlinked item.",
            revision: ledger.currentRevision + 1,
          },
          project: input.project,
          source: input.source,
          type: LEDGER_CLOSE_EVENT_TYPE,
        },
        input.identity,
      );
      return true;
    } catch {
      // Swallowed on purpose. The caller is about to receive the original
      // failure, and masking it with a cleanup error would hide the actionable
      // one. An un-abandoned ledger is visible in the projection.
      return false;
    }
  }

  async startLifecycleWork(
    input: StartLifecycleWorkInput,
    identity?: AuthenticatedRequestIdentity,
  ): Promise<StartLifecycleWorkResult> {
    validateInput(input);

    const ledgerId = input.ledgerId?.trim() || buildDefaultLedgerId();
    const implementationTaskId =
      input.implementationTaskId?.trim() || buildDefaultImplementationTaskId(ledgerId);
    const implementationItemId = DEFAULT_IMPLEMENTATION_ITEM_ID;
    const implementationPhase: TaskPhase = TASK_PHASE.implementation;

    // Step 1: create the planning ledger with one open implementation
    // item. Same shape as proofs/auto-workflow/run-proof.ts:18.
    const ledgerCreateEvent = await this.memoryService.appendEvent(
      {
        content: input.description.trim(),
        context: {
          goal: input.description.trim(),
          items: [
            {
              item_id: implementationItemId,
              status: LEDGER_ITEM_STATUS_OPEN,
              summary: input.description.trim(),
            },
          ],
          ledger_id: ledgerId,
          ledger_status: LEDGER_STATUS_OPEN,
          revision: LEDGER_INITIAL_REVISION,
        },
        project: input.project.trim(),
        source: input.source,
        type: LEDGER_CREATE_EVENT_TYPE,
      },
      identity,
    );

    // Step 2: delegate to the existing ledger-task primitive. This is
    // the same call shape used by the MCP create_task_from_planning_ledger
    // tool and the auto-workflow proof; A4 does not reimplement it.
    //
    // Keep the ledger-link annotation for operator readability, but
    // persist the reviewer hint on the implementation task context so
    // the review handoff can route deterministically.
    const reviewerHint = input.reviewerHint?.trim();
    const linkContent = reviewerHint
      ? `Linked planning ledger item ${implementationItemId} to Runtime task ${implementationTaskId}. ${REVIEWER_HINT_CONTEXT_KEY}=${reviewerHint}`
      : undefined;

    let taskResult;
    try {
      taskResult = await this.ledgerTasksService.createTaskFromPlanningLedger(
        {
          assignedTo: input.assignedTo,
          content: linkContent,
          decisionRef: input.decisionRef,
          itemId: implementationItemId,
          ledgerId,
          phase: implementationPhase,
          project: input.project.trim(),
          requiredEvidence: input.evidenceRequired,
          reviewerHint,
          responseMode: input.responseMode,
          source: input.source,
          summary: input.description.trim(),
          taskId: implementationTaskId,
          taskType: input.taskType,
          workspaceIntent: input.workspaceIntent,
        },
        identity,
      );
    } catch (error) {
      const abandoned = await this.abandonOrphanedLedger({
        identity,
        ledgerId,
        project: input.project.trim(),
        reason: errorMessageOrFallback(error, "Unknown task creation failure."),
        source: input.source,
      });

      // Presentation fix. The refusal describes the task it tried to create,
      // including its requested lifecycle status, which reads as confirmation
      // that the task exists. It does not. Without this an operator follows the
      // remediation and links a decision to an id that was never written --
      // which is exactly what happened in Round 5.
      throw annotateUnpersistedTask(error, {
        ledgerAbandoned: abandoned,
        ledgerId,
        taskId: implementationTaskId,
      });
    }

    return {
      front_door_action: "start_lifecycle_work",
      implementation_task_event: input.responseMode === "minimal" || input.responseMode === "compact"
        ? compactApiEvent((taskResult.task_event as Record<string, unknown> | null) ?? null)
        : (taskResult.task_event as ReturnType<typeof toApiEnvelope> | null) ?? null,
      implementation_task_id: implementationTaskId,
      ledger_create_event: input.responseMode === "minimal" || input.responseMode === "compact"
        ? toApiMinimalTaskEventEnvelope(ledgerCreateEvent)
        : toApiEnvelope(ledgerCreateEvent),
      ledger_id: ledgerId,
      ledger_link_event: input.responseMode === "minimal" || input.responseMode === "compact"
        ? compactApiEvent((taskResult.ledger_link_event as Record<string, unknown> | null) ?? null)
        : (taskResult.ledger_link_event as ReturnType<typeof toApiEnvelope> | null) ?? null,
      project: input.project.trim(),
      task_team_state: (taskResult.task_team_state as Record<string, unknown>) ?? null,
    };
  }
}
