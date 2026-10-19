import {
  AI_WORKER_CATALOG,
  aiWorkerAgentId,
  defaultProfileAiWorkerProfiles,
} from "@datacore/platform-contracts/ai-worker-catalog";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import {
  MEMORY_ACCESS_PATTERNS,
  ROLE_GUIDANCE_CONTRACT,
} from "../memory/access-patterns.js";
import { FRONT_DOOR_BRIEFING_BUDGET_TOKENS_MAX } from "../../platform/contracts/bounds.js";
import { estimateTokens } from "../../platform/contracts/token-estimate.js";
import { ConfigurationError } from "../../platform/errors/index.js";
import type { FactsService } from "../facts/service.js";
import {
  type ApiResponseMode,
  toApiTaskTeamState,
  toApiWorkers,
  toApiWorkerSummary,
} from "../tasks/serializers.js";
import type { TasksService } from "../tasks/service.js";
import type { WorkersService } from "../workers/service.js";

/**
 * Phase 4.5 cache_hints: names the top-level response fields that hold the
 * same logical value across multiple front_door_briefing calls in a typical
 * session. Consumers (Claude Desktop, future wrappers) use these to apply
 * provider-specific prompt-cache markers.
 *
 * "Stable" here means: a sequential pair of briefing calls 5 minutes apart
 * in the same project will return byte-for-byte identical content for these
 * fields, barring an explicit project-config change or a bundle upgrade.
 *
 * Everything else in the response is treated as variable.
 */
export const CACHE_HINTS_STABLE_FIELDS: readonly string[] = [
  "role_guidance",
  "worker_liveness_caveat",
] as const;

export const CACHE_HINTS_SCHEMA_VERSION = 1;

interface FrontDoorBriefingInput {
  readonly budgetTokens?: number;
  readonly decisionsLimit?: number;
  readonly frontDoorIdentity: string;
  readonly lessonsLimit?: number;
  readonly project?: string;
  readonly responseMode?: ApiResponseMode;
  readonly taskId?: string;
  readonly taskLimit?: number;
}

function toTaskSummary(task: Record<string, unknown>): Record<string, unknown> {
  return {
    assigned_to: task.assigned_to ?? null,
    phase: task.phase ?? null,
    status: task.status,
    summary: task.summary,
    task_id: task.task_id,
    task_type: task.task_type ?? null,
    updated_at: task.updated_at ?? null,
  };
}

function factSummary(fact: {
  readonly factId: string;
  readonly source: string;
  readonly summary: string;
  readonly tags: readonly string[];
  readonly timestamp: string;
}): Record<string, unknown> {
  return {
    fact_id: fact.factId,
    source: fact.source,
    summary: fact.summary,
    tags: fact.tags,
    timestamp: fact.timestamp,
  };
}

// 2026-08-25: roleGuidance below is a module-level frozen const, so this helper
// runs at IMPORT time. It looked up "copilot" by name and threw when absent, so
// commenting the non-official families out of the catalog would have stopped
// Runtime from starting. Derive by phase from the registry, and never throw --
// operator-facing prose is not worth taking the process down for.
function agentIdForPhase(phase: string): string {
  const worker = defaultProfileAiWorkerProfiles().find((entry) =>
    entry.phases.some((declaredPhase) => declaredPhase === phase)
  );
  return worker?.agent_id ?? "example-worker@model";
}

function workerCatalogBriefing(): readonly Record<string, unknown>[] {
  return AI_WORKER_CATALOG.map((worker) => {
    const defaultModelAlias = "defaultModelAlias" in worker
      ? worker.defaultModelAlias
      : undefined;
    const defaults = typeof defaultModelAlias === "string"
      ? {
          default_model_alias: defaultModelAlias,
          default_worker_pattern: aiWorkerAgentId(worker.agentFamily, defaultModelAlias),
        }
      : {};
    return {
      cli: worker.cli,
      ...defaults,
      model_aliases: worker.modelAliases,
      lifecycle_slices: worker.lifecycleSlices,
      phases: worker.phases,
      primary_use: worker.primaryUse,
      strengths: worker.strengths,
      avoid_first_when: worker.avoidFirstWhen,
      known_issue: worker.knownIssue,
      handling_rule: worker.handlingRule,
      support_status: worker.supportStatus,
    };
  });
}

const roleGuidance = Object.freeze({
  contract: ROLE_GUIDANCE_CONTRACT,
  front_door_rules: [
    "Act as the human/operator front door: inspect Runtime state, record decisions, assign canonical workers, and wake workers through Coordinator.",
    "Use worker_catalog as the product-owned AI worker selection table; do not rely on private repo notes for default worker choice.",
    `Use ${agentIdForPhase("implementation")} for implementation and rework tasks.`,
    `Use review-phase identities only for review tasks; prefer ${agentIdForPhase("review")} for high-value review.`,
    "If the source work is design or implementation and needs audit/review, create or use a linked phase=review task before assigning a review worker.",
    "Before wake_worker, check lifecycle_readiness and dispatch_preflight; after wake_worker, report task_team_state, worker_launcher_preflight when present, blockers, and worker evidence.",
  ],
  role_boundaries: [
    "Do not bypass Runtime or Coordinator.",
    "Do not assign normal product work to service identities or local smoke-test worker identities.",
    `Do not treat ${agentIdForPhase("review")} as the team coordinator; it is a review worker today.`,
    "Do not assign design-phase or implementation-phase tasks directly to a review worker; route them through a linked review task.",
    "Do not blur implementation and review: the implementation family builds and reworks, the review family reviews and recommends approve or rework.",
  ],
  assignment_patterns: {
    implementation: agentIdForPhase("implementation"),
    rework: agentIdForPhase("rework"),
    review: `${agentIdForPhase("review")} with phase=review`,
    design: "human front door or explicitly assigned specialist; create a linked review task for review",
    coordination: "operator-provided Coordinator service identity only",
  },
  worker_catalog: workerCatalogBriefing(),
  // Phase 5: lazy memory access patterns. Tells workers (and operators)
  // which Runtime tool to call when they need context, in cost order.
  // Single source of truth lives in features/memory/access-patterns.ts
  // so warm_start preamble and any future consumer pick up additions
  // without per-surface edits.
  memory_access_patterns: MEMORY_ACCESS_PATTERNS,
});

function roleGuidanceFor(frontDoorIdentity: string): Record<string, unknown> {
  return {
    ...roleGuidance,
    front_door_identity: frontDoorIdentity,
  };
}

export class FrontDoorBriefingService {
  constructor(
    private readonly tasksService: TasksService,
    private readonly factsService: FactsService,
    private readonly workersService: WorkersService,
  ) {}

  async assembleBriefing(input: FrontDoorBriefingInput): Promise<Record<string, unknown>> {
    const decisionsLimit = input.decisionsLimit ?? 10;
    const frontDoorIdentity = input.frontDoorIdentity.trim();
    if (!frontDoorIdentity) {
      throw new Error("frontDoorIdentity is required");
    }
    const lessonsLimit = input.lessonsLimit ?? 10;
    const taskLimit = input.taskLimit ?? 50;
    const fullRoleGuidance = roleGuidanceFor(frontDoorIdentity);

    // Project is an explicit per-request boundary (ADR 0019): the briefing never
    // synthesizes a work project. A caller that wants a cross-project view must pass
    // project="*" explicitly. Missing project fails closed here rather than landing
    // reads in a silent default namespace.
    const project = input.project?.trim();
    if (!project) {
      throw new ConfigurationError(
        '"project" is required. Pass an explicit project (or "*" for all projects); the front door never selects a default project.',
        422,
        { parameter: "project" },
      );
    }

    if (
      input.budgetTokens !== undefined &&
      (!Number.isInteger(input.budgetTokens) ||
        input.budgetTokens < 1 ||
        input.budgetTokens > FRONT_DOOR_BRIEFING_BUDGET_TOKENS_MAX)
    ) {
      throw new ConfigurationError(
        `"budget_tokens" must be an integer between 1 and ${FRONT_DOOR_BRIEFING_BUDGET_TOKENS_MAX}.`,
        422,
        { parameter: "budget_tokens" },
      );
    }

    // One registry+presence read for the whole briefing. Every worker lookup
    // below -- the top-level workers array and each task's eligible_workers --
    // reads from this same snapshot. Previously each did its own load, so a
    // briefing performed one presence read per task plus one for the top-level
    // array; presence is rewritten on every heartbeat, so those reads could
    // disagree and the response could report a worker heartbeat_live at the top
    // level and not_live inside a task. That self-contradiction is what was
    // reported in Round 5.
    const workerSnapshot = await this.workersService.resolveSnapshot();

    const [tasksResp, decisionsResp, lessonsResp, workersResp] = await Promise.all([
      this.tasksService.listTasks({
        limit: taskLimit,
        project,
        status: input.taskId ? "all" : "active",
        taskId: input.taskId,
      }),
      decisionsLimit === 0
        ? Promise.resolve({ results: [] })
        : this.factsService.listFacts({
          limit: decisionsLimit,
          project,
          type: "decision",
        }),
      lessonsLimit === 0
        ? Promise.resolve({ results: [] })
        : this.factsService.listFacts({
          limit: lessonsLimit,
          project,
          type: "lesson",
        }),
      Promise.resolve(this.workersService.listWorkers({ state: "all" }, workerSnapshot)),
    ]);

    const tasksByPhase: Record<string, Array<Record<string, unknown>>> = {};
    const taskRefs: Array<{ readonly project: string; readonly taskId: string }> = [];
    for (const task of tasksResp.tasks) {
      const apiTask = {
        assigned_to: task.assignedTo,
        phase: task.phase,
        status: task.status,
        summary: task.summary,
        task_id: task.taskId,
        task_type: task.taskType,
        updated_at: task.updatedAt,
      };
      const phase = task.phase ?? "unphased";
      tasksByPhase[phase] = tasksByPhase[phase] ?? [];
      tasksByPhase[phase].push(toTaskSummary(apiTask));
      taskRefs.push({ project: task.project, taskId: task.taskId });
    }

    const teamStates = await Promise.all(
      taskRefs.map((taskRef) =>
        this.tasksService.getTaskTeamState(
          {
            project: taskRef.project,
            taskId: taskRef.taskId,
          },
          this.workersService,
          workerSnapshot,
        ),
      ),
    );

    const blockers: Array<Record<string, unknown>> = [];
    const nextSteps: Array<Record<string, unknown>> = [];
    for (const state of teamStates) {
      for (const blocker of state.lifecycleReadiness.blockers) {
        blockers.push({
          category: blocker.category,
          ...(blocker.escalationReason ? { escalation_reason: blocker.escalationReason } : {}),
          ...(blocker.missingEvidence ? { missing_evidence: blocker.missingEvidence } : {}),
          reason: blocker.reason,
          ...(blocker.relatedTaskId ? { related_task_id: blocker.relatedTaskId } : {}),
          task_id: state.taskId,
        });
      }

      if (state.wakeReadiness.state === "ready" && state.lifecycleReadiness.ready) {
        nextSteps.push({
          hint: `Eligible worker available and lifecycle ready: ${state.wakeReadiness.reason}`,
          phase: state.phase ?? null,
          status: state.status,
          task_id: state.taskId,
        });
      } else if (state.wakeReadiness.state === "ready") {
        nextSteps.push({
          hint: `Worker eligible but lifecycle not ready: ${state.lifecycleReadiness.summary}`,
          phase: state.phase ?? null,
          status: state.status,
          task_id: state.taskId,
        });
      } else if (state.wakeReadiness.state === "leased") {
        nextSteps.push({
          hint: `Already in flight (leased): ${state.wakeReadiness.reason}`,
          phase: state.phase ?? null,
          status: state.status,
          task_id: state.taskId,
        });
      }
    }

    const projectContext: Record<string, unknown> = {
      project: tasksResp.project,
      source: "explicit_argument",
    };
    if (input.taskId) {
      projectContext.scoped_to_task_id = input.taskId;
    }

    const baseResponse: Record<string, unknown> = {
      active_tasks_by_phase: tasksByPhase,
      blockers,
      next_steps: nextSteps,
      project_context: projectContext,
      recent_decisions: decisionsResp.results.map(factSummary),
      recent_lessons: lessonsResp.results.map(factSummary),
      role_guidance: input.responseMode === "compact"
        ? {
            assignment_patterns: roleGuidance.assignment_patterns,
            contract: roleGuidance.contract,
            worker_catalog_ref: "front_door_briefing(response_mode=full).role_guidance.worker_catalog",
          }
        : fullRoleGuidance,
      task_team_states: teamStates.map((state) => toApiTaskTeamState(state, input.responseMode)),
      worker_liveness_caveat:
        "The 'live' flag follows the configured worker presence contract " +
        `(${workersResp.presenceSource.contract}). Heartbeat-aware launchers ` +
        "surface liveness_state and last_heartbeat_at so callers can distinguish " +
        "fresh heartbeat evidence from stale or legacy launcher hints. Rely on " +
        "Coordinator and task readback for actual work progress.",
      worker_summary: toApiWorkerSummary(workersResp.workers),
      workers: toApiWorkers(workersResp.workers, input.responseMode),
      // Phase 4.5: cache_hints lets consumers split this response into
      // cacheable + non-cacheable portions when constructing LLM prompts.
      // The hints are themselves stable across calls (driven by a constant).
      cache_hints: {
        schema_version: CACHE_HINTS_SCHEMA_VERSION,
        stable_fields: [...CACHE_HINTS_STABLE_FIELDS],
      },
    };

    // Apply token budget if requested. Drop layers in cost-descending order:
    // worker_catalog (largest static section) → lessons → decisions →
    // workers detail (keep worker_summary) → task_team_states detail.
    // Essential navigation data (tasks, blockers, next_steps, project_context,
    // worker_summary, worker_liveness_caveat) is never dropped.
    const layersDropped: string[] = [];
    if (input.budgetTokens !== undefined) {
      const maxChars = input.budgetTokens * 4; // CHARS_PER_TOKEN
      // Drop order: most expendable first, most essential last.
      const dropSteps: Array<{ layer: string; apply: () => void }> = [
        {
          layer: "B1:worker_catalog",
          apply: () => {
            const roleGuidance = baseResponse.role_guidance;
            if (isJsonObject(roleGuidance) && "worker_catalog" in roleGuidance) {
              baseResponse.role_guidance = {
                ...roleGuidance,
                worker_catalog: undefined,
                worker_catalog_ref:
                  "front_door_briefing(response_mode=full).role_guidance.worker_catalog",
              };
            }
          },
        },
        {
          layer: "B2:recent_lessons",
          apply: () => {
            baseResponse.recent_lessons = [];
          },
        },
        {
          layer: "B3:recent_decisions",
          apply: () => {
            baseResponse.recent_decisions = [];
          },
        },
        {
          layer: "B4:workers_detail",
          apply: () => {
            baseResponse.workers = [];
          },
        },
        {
          layer: "B5:task_team_states",
          apply: () => {
            baseResponse.task_team_states = [];
          },
        },
      ];

      for (const step of dropSteps) {
        if (JSON.stringify(baseResponse).length <= maxChars) {
          break;
        }
        step.apply();
        layersDropped.push(step.layer);
      }
    }

    const serialized = JSON.stringify(baseResponse);
    return {
      ...baseResponse,
      layers_dropped: layersDropped,
      token_estimate: estimateTokens(serialized),
    };
  }
}
