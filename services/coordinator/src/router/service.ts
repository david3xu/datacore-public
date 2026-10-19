import { defaultProfileAiWorkerProfiles } from "@datacore/platform-contracts/ai-worker-catalog";
import { readOptionalString, readOptionalStringArray } from "@datacore/lifecycle-vocabulary";
import { ConfigurationError } from "@datacore/runtime-client";
import type { CliExecutorProfile, CoordinatorTask, ExecutorProfile } from "../executor/contract.js";

// 2026-08-25: these remediation blocks are module-level consts, so the catalog
// lookup runs at import time. It used to look up "copilot" and "codex" by name and
// throw when absent -- so commenting those families out of the catalog stopped
// the Coordinator from starting at all, for the sake of an example string.
//
// Two changes: derive the family from the registry instead of naming one, and
// never throw. An illustrative agent id is not worth taking the process down, so
// an empty registry yields a placeholder rather than an exception.
const EXAMPLE_AGENT_ID = defaultProfileAiWorkerProfiles()[0]?.agent_id ?? "example-worker@model";

function exampleExecutorId(phase: string): string {
  return `${EXAMPLE_AGENT_ID.replace("@", "-")}-${phase}`;
}

export const EXECUTOR_PROFILE_ZERO_MATCH_REMEDIATION = {
  action_required:
    "Register a Coordinator executor profile that matches the task project, phase, task_type, and target agent, or retarget the task to a registered agent.",
  allowed_shape: {
    executor_profile: {
      executor_id: "profile-id",
      mode: "cli",
      target_agent: "agent-id",
      projects: ["project-id"],
      phases: ["implementation"],
      task_types: ["task-type"],
    },
    task_context_override: {
      assigned_to: "registered-agent-id",
      context: {
        executor_profile_id: "profile-id",
      },
    },
  },
  example: {
    executor_profile: {
      executor_id: exampleExecutorId("implementation"),
      mode: "cli",
      target_agent: EXAMPLE_AGENT_ID,
      projects: ["auto-workflow-evidence-gate-canary"],
      phases: ["implementation"],
    },
  },
  remediation_kind: "executor_profile_zero_match",
} as const;

export const EXECUTOR_PROFILE_TOO_MANY_MATCH_REMEDIATION = {
  action_required:
    "Disambiguate the task by selecting one executor profile explicitly, or narrow the executor profile filters so only one most-specific profile matches.",
  allowed_shape: {
    task_context_override: {
      context: {
        executor_profile_id: "profile-id",
      },
    },
    executor_profile_filters: {
      projects: ["project-id"],
      phases: ["implementation"],
      task_types: ["task-type"],
    },
  },
  example: {
    task_update: {
      context: {
        executor_profile_id: exampleExecutorId("implementation"),
      },
    },
  },
  remediation_kind: "executor_profile_too_many_match",
} as const;

interface ExecutorRouteRemediation {
  readonly action_required: string;
  readonly allowed_shape: Record<string, unknown>;
  readonly example: Record<string, unknown>;
  readonly remediation_kind:
    | typeof EXECUTOR_PROFILE_ZERO_MATCH_REMEDIATION.remediation_kind
    | typeof EXECUTOR_PROFILE_TOO_MANY_MATCH_REMEDIATION.remediation_kind;
  readonly matching_profiles?: readonly ExecutorProfileSummary[];
  readonly registered_profiles_in_project?: readonly ExecutorProfileSummary[];
  readonly requested_profile_id?: string;
}

interface ExecutorProfileSummary {
  readonly mcp_tool_bundles: readonly string[] | null;
  readonly phases: readonly string[] | null;
  readonly profile_id: string;
  readonly projects: readonly string[] | null;
  readonly target_agent: string;
  readonly task_types: readonly string[] | null;
}

function matchesProject(profile: ExecutorProfile, project: string): boolean {
  return !profile.projects || profile.projects.length === 0 || profile.projects.includes(project);
}

function matchesPhase(profile: ExecutorProfile, phase?: string): boolean {
  if (!phase || !profile.phases || profile.phases.length === 0) {
    return true;
  }
  return profile.phases.includes(phase);
}

function matchesTaskType(profile: ExecutorProfile, taskType?: string): boolean {
  if (!profile.taskTypes || profile.taskTypes.length === 0) {
    return true;
  }
  return taskType !== undefined && profile.taskTypes.includes(taskType);
}

function hasExplicitTaskTypeMatch(profile: ExecutorProfile, taskType?: string): boolean {
  return taskType !== undefined
    && profile.taskTypes !== undefined
    && profile.taskTypes.includes(taskType);
}

function readRequestedProfileId(task: CoordinatorTask): string | undefined {
  const profileId = task.context?.executor_profile_id ?? task.context?.profile_id;
  return readOptionalString(profileId);
}

/**
 * P1-1: read the optional `prefer_lean` task hint.
 *
 * Strictly boolean — only the literal value `true` enables the
 * lean-tier filter. Anything else (false, undefined, "true" string,
 * 1, etc.) is treated as "no preference", which preserves the existing
 * default routing path for every task that doesn't explicitly opt in.
 *
 * Strict matching avoids the truthy-string-zoo footgun documented in
 * the project's standing rules: an env-style "1"/"true"/"yes" parser
 * here would make `prefer_lean: 0` and `prefer_lean: "no"` look like
 * opt-in.
 *
 * Returns `false` (not `undefined`) when absent so the call site can
 * compare with `===` without a `?? false` fallback.
 */
function readPreferLean(task: CoordinatorTask): boolean {
  return task.context?.prefer_lean === true;
}

function readRequestedMcpToolBundles(task: CoordinatorTask): readonly string[] {
  const value = task.context?.required_mcp_tool_bundles
    ?? task.context?.mcp_tool_bundles
    ?? task.context?.required_mcp_tool_bundle
    ?? task.context?.mcp_tool_bundle;

  const scalar = readOptionalString(value);
  return scalar ? [scalar] : readOptionalStringArray(value);
}

function copyNonEmptyStrings(values: readonly string[] | undefined): readonly string[] | null {
  return values?.length ? [...values] : null;
}

function profileSummary(profile: ExecutorProfile): ExecutorProfileSummary {
  return {
    mcp_tool_bundles: copyNonEmptyStrings(profile.mcpToolBundles),
    phases: copyNonEmptyStrings(profile.phases),
    profile_id: profile.executorId,
    projects: copyNonEmptyStrings(profile.projects),
    target_agent: profile.targetAgent,
    task_types: copyNonEmptyStrings(profile.taskTypes),
  };
}

function specificityScore(profile: ExecutorProfile, task: CoordinatorTask): number {
  let score = 0;
  if (profile.projects && profile.projects.length > 0 && profile.projects.includes(task.project)) {
    score += 4;
  }
  if (task.phase && profile.phases && profile.phases.includes(task.phase)) {
    score += 2;
  }
  if (hasExplicitTaskTypeMatch(profile, task.taskType)) {
    score += 1;
  }
  return score;
}

function buildZeroMatchRemediation(
  task: CoordinatorTask,
  profiles: readonly ExecutorProfile[],
  requestedProfileId?: string,
): ExecutorRouteRemediation {
  const registeredProfiles: ExecutorProfileSummary[] = [];
  for (const profile of profiles) {
    if (profile.mode === "cli" && matchesProject(profile, task.project)) {
      registeredProfiles.push(profileSummary(profile));
    }
  }
  return {
    ...EXECUTOR_PROFILE_ZERO_MATCH_REMEDIATION,
    registered_profiles_in_project: registeredProfiles,
    ...(requestedProfileId ? { requested_profile_id: requestedProfileId } : {}),
  };
}

function buildTooManyMatchRemediation(
  profiles: readonly ExecutorProfile[],
  requestedProfileId?: string,
): ExecutorRouteRemediation {
  return {
    ...EXECUTOR_PROFILE_TOO_MANY_MATCH_REMEDIATION,
    matching_profiles: profiles.map(profileSummary),
    ...(requestedProfileId ? { requested_profile_id: requestedProfileId } : {}),
  };
}

export class RouteNotFoundError extends Error {
  readonly remediation: ExecutorRouteRemediation;

  constructor(
    task: CoordinatorTask,
    profiles: readonly ExecutorProfile[],
    requestedProfileId?: string,
  ) {
    super(
      `No executor profile matched task "${task.taskId}" in project "${task.project}"${task.assignedTo ? ` for target agent "${task.assignedTo}"` : ""}${task.phase ? ` in phase "${task.phase}"` : ""}.`,
    );
    this.name = "RouteNotFoundError";
    this.remediation = buildZeroMatchRemediation(task, profiles, requestedProfileId);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class AmbiguousRouteError extends Error {
  readonly remediation: ExecutorRouteRemediation;

  constructor(
    taskId: string,
    profiles: readonly ExecutorProfile[],
    requestedProfileId?: string,
  ) {
    super(
      `Task "${taskId}" matched more than one executor profile: ${profiles.map((profile) => profile.executorId).join(", ")}.`,
    );
    this.name = "AmbiguousRouteError";
    this.remediation = buildTooManyMatchRemediation(profiles, requestedProfileId);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class TaskRouter {
  private readonly profiles: readonly ExecutorProfile[];

  /**
   * True when at least one registered profile could serve a task in this phase.
   *
   * A profile with no `phases` filter matches any phase, mirroring
   * profileMatchesTask, so an unphased profile makes every phase covered. That is
   * deliberate: such a profile really can take the work, so Coordinator does own
   * it.
   *
   * Used by dispatch to decide whether a front-door-owned phase should be left
   * alone or dispatched normally. Kept here rather than in the dispatch service
   * because `profiles` is private and this is a question about the routing table.
   */
  coversPhase(phase: string): boolean {
    return this.profiles.some(
      (profile) =>
        profile.phases === undefined
        || profile.phases.length === 0
        || profile.phases.includes(phase),
    );
  }

  constructor(profiles: readonly ExecutorProfile[]) {
    const ids = new Set<string>();
    for (const profile of profiles) {
      if (ids.has(profile.executorId)) {
        throw new ConfigurationError(
          `Duplicate executor profile id "${profile.executorId}" is not allowed.`,
        );
      }
      ids.add(profile.executorId);
    }

    // Gap-10: a tie-break default only disambiguates if it is itself
    // unambiguous. Reject more than one isDefault profile that share the same
    // routing scope (phase/project/task_type signature) — those would always
    // tie together and defeat the tie-break, surfacing later as a per-task
    // AmbiguousRouteError. Fail loud here at construction instead. (Subtler
    // partial-overlap misconfigurations remain caught at routing time.)
    const defaultScopeOwners = new Map<string, string[]>();
    for (const profile of profiles) {
      if (profile.isDefault !== true) {
        continue;
      }
      const scopeKey = JSON.stringify({
        phases: [...(profile.phases ?? [])].sort(),
        projects: [...(profile.projects ?? [])].sort(),
        taskTypes: [...(profile.taskTypes ?? [])].sort(),
      });
      const owners = defaultScopeOwners.get(scopeKey) ?? [];
      owners.push(profile.executorId);
      defaultScopeOwners.set(scopeKey, owners);
    }
    for (const owners of defaultScopeOwners.values()) {
      if (owners.length > 1) {
        throw new ConfigurationError(
          `Multiple isDefault executor profiles share the same routing scope and would tie ambiguously: ${owners.join(", ")}. At most one default is allowed per phase/project/task_type scope.`,
        );
      }
    }

    this.profiles = profiles;
  }

  routeTask(task: CoordinatorTask): CliExecutorProfile {
    const requestedProfileId = readRequestedProfileId(task);
    const requestedMcpToolBundles = readRequestedMcpToolBundles(task);
    const preferLean = readPreferLean(task);
    const baseMatches = this.profiles.filter((profile) => {
      if (profile.mode !== "cli") {
        return false;
      }
      if (requestedProfileId && profile.executorId !== requestedProfileId) {
        return false;
      }
      // P1-1: prefer_lean filter. Only applies when the caller did NOT
      // pin an explicit executor_profile_id — explicit-ID wins because
      // it's strictly more specific than a tier preference. This avoids
      // the surprising "I set prefer_lean=true AND executor_profile_id
      // and got RouteNotFoundError" trap. When both are set, the
      // explicit profile is routed to regardless of its tier; that
      // matches the user's likely intent ("I asked for THAT profile").
      if (!requestedProfileId && preferLean && profile.tier !== "lean") {
        return false;
      }
      if (!matchesProject(profile, task.project)) {
        return false;
      }
      if (!matchesPhase(profile, task.phase)) {
        return false;
      }
      if (!matchesTaskType(profile, task.taskType)) {
        return false;
      }
      if (requestedMcpToolBundles.length > 0) {
        const profileBundles = new Set<string>(profile.mcpToolBundles);
        if (!requestedMcpToolBundles.every((bundle) => profileBundles.has(bundle))) {
          return false;
        }
      }
      if (task.assignedTo) {
        return profile.targetAgent === task.assignedTo;
      }
      return true;
    });

    let maxScore = Number.NEGATIVE_INFINITY;
    const matches: CliExecutorProfile[] = [];
    for (const profile of baseMatches) {
      const score = specificityScore(profile, task);
      if (score > maxScore) {
        maxScore = score;
        matches.length = 0;
      }
      if (score === maxScore) {
        matches.push(profile);
      }
    }

    const [match] = matches;
    if (!match) {
      throw new RouteNotFoundError(task, this.profiles, requestedProfileId);
    }
    if (matches.length > 1) {
      // Gap-10: break a max-specificity tie with the single profile marked
      // `isDefault` for this match group (e.g. the canonical reviewer for an
      // auto-created review task that carries no explicit agent or
      // executor_profile_id). Zero or multiple defaults stays ambiguous and
      // fails loud, preserving the explicit-or-fail routing contract.
      const defaults = matches.filter((profile) => profile.isDefault === true);
      const [defaultProfile] = defaults;
      if (defaults.length === 1 && defaultProfile) {
        return defaultProfile;
      }
      throw new AmbiguousRouteError(task.taskId, matches, requestedProfileId);
    }

    return match;
  }
}
