import {
  AGY_CLI_MODEL_ALIASES,
  CLAUDE_CODE_MODEL_ALIASES,
  CODEX_CLI_MODEL_ALIASES,
} from "./model-aliases.ts";

export type AiWorkerPhase = "research" | "design" | "decision" | "implementation" | "rework" | "review" | "close" | "orchestration";
export type AiWorkerCli = "claude-code" | "codex" | "agy";
export type AiWorkerFamily = "claude-worker" | "claude-review" | "codex-worker" | "codex-review" | "agy" | "agy-review";

interface AiWorkerCatalogEntryBase {
  readonly agentFamily: AiWorkerFamily;
  readonly avoidFirstWhen: string;
  readonly cli: AiWorkerCli;
  readonly handlingRule: string;
  readonly knownIssue: string;
  readonly lifecycleSlices: readonly string[];
  readonly phases: readonly AiWorkerPhase[];
  readonly primaryUse: string;
  readonly strengths: readonly string[];
  readonly supportStatus: "product-owned" | "additive-not-default";
}

interface AiWorkerCatalogEntryCommon extends AiWorkerCatalogEntryBase {
  readonly modelAliases: readonly string[];
}

export type AiWorkerCatalogEntry = AiWorkerCatalogEntryCommon & (
  | {
      readonly defaultModelAlias: string;
      readonly defaultProfilePhases?: readonly AiWorkerPhase[];
      readonly inDefaultProfile: true;
    }
  | {
      readonly defaultModelAlias?: never;
      readonly defaultProfilePhases?: never;
      readonly inDefaultProfile: false;
    }
);

export const AI_WORKER_CATALOG = [
  {
    // Native Claude Code worker using its own Anthropic account.
    //
    // Named "claude-worker" rather than the natural "claude-code" because the
    // front_door role-skill matches by containment on "claude-code" and resolves
    // by FIRST match, so a claude-code@ identity would be granted the front_door
    // bundle instead of implementation_worker. See the matching comment in
    // packages/runtime-contracts/src/role-skills.ts.
    //
    // Effort is a per-dispatch setting mapped from task_complexity by the bridge.
    // It does not belong in modelAliases, which define worker identity.
    agentFamily: "claude-worker",
    avoidFirstWhen: "the task is review-only (use claude-review)",
    cli: "claude-code",
    defaultModelAlias: "sonnet",
    handlingRule: "dispatch with -p, --permission-mode bypassPermissions, and an inline --mcp-config pointing at the Datacore MCP bridge; ALWAYS pass --model explicitly so the host operator's default model never decides the dispatch",
    inDefaultProfile: true,
    knownIssue: "provider-direct, so it bypasses Gateway entirely: no gateway_usage_recorded events, no cost_cents, and spend lands on the Anthropic subscription outside the Azure spend band (G5) and the pricing table (G3). Model aliases track \"latest\" rather than pinning a version, so the model behind claude-worker@opus can change under you without a catalog edit.",
    lifecycleSlices: ["direct_implementation_tight_edit_test", "runtime_backed_implementation_worker"],
    modelAliases: CLAUDE_CODE_MODEL_ALIASES,
    phases: ["implementation", "rework"],
    primaryUse: "primary implementation and rework worker",
    strengths: ["native Anthropic auth, so it survives an Azure-side outage and a LiteLLM outage alike", "per-dispatch model and effort selection through the CLI's own --model/--effort flags", "inline MCP config, so no stateful registration step"],
    supportStatus: "product-owned",
  },
  {
    // Review-only sibling; Runtime role-skill matching resolves role skills by
    // FIRST match, so one agent id cannot hold both implementation_worker and
    // review_worker. The split is also what satisfies assertReviewerIsolation in
    // services/coordinator/src/executor/config.ts, which rejects a review-phase
    // profile targeting the same agent as an implementation-phase profile.
    agentFamily: "claude-review",
    avoidFirstWhen: "the task is implementation or rework rather than a linked review task, or the work under review was produced by claude-worker on the same task",
    cli: "claude-code",
    defaultModelAlias: "opus",
    handlingRule: "assign to review-phase tasks only; same CLI and auth as claude-worker, only the Runtime role differs",
    inDefaultProfile: true,
    knownIssue: "shares the claude-worker install and provider account, so it can review work its own family produced and it inherits the same Gateway-bypass gap; Coordinator has no same-worker-review guard today",
    lifecycleSlices: ["review_and_critique"],
    modelAliases: CLAUDE_CODE_MODEL_ALIASES,
    phases: ["review"],
    primaryUse: "formal review and critique",
    strengths: ["keeps review routable without widening MCP tool grants", "independent of the Azure foundry and LiteLLM"],
    supportStatus: "product-owned",
  },
  {
    // The official Codex CLI worker: the `codex` binary talking to OpenAI with its
    // own auth. The retired "codex" family was a codex-azure wrapper pointed at
    // Azure GPT through LiteLLM -- different CLI, auth, cost path and failure modes.
    //
    // Named "codex-worker" rather than bare "codex" for symmetry with
    // claude-worker/claude-review and to make the implementation/review split
    // legible in agent IDs. Runtime role skills grant this family explicitly;
    // the retired bare codex identity is not a worker profile.
    //
    // Effort is deliberately NOT part of identity, same as claude-worker. Codex
    // spells it `model_reasoning_effort` and takes it via `-c`; it is a per-dispatch
    // cost dial mapped from task_complexity by reasoningEffortForTaskComplexity in the
    // bridge, not a component of the model alias.
    agentFamily: "codex-worker",
    avoidFirstWhen: "the task is review-only (use codex-review)",
    cli: "codex",
    defaultModelAlias: "gpt-6-luna",
    handlingRule: "dispatch with `codex exec` for non-interactive runs and ALWAYS pass -m explicitly so the host operator's ~/.codex/config.toml default model never decides the dispatch; set effort with `-c model_reasoning_effort=<level>`",
    inDefaultProfile: true,
    knownIssue: "provider-direct, so it bypasses Gateway entirely: no gateway_usage_recorded events, no cost_cents, and spend lands on the OpenAI subscription outside the Azure spend band (G5) and the pricing table (G3). Model slugs are explicitly allowlisted, so a newer family needs a catalog edit rather than arriving silently; conversely the slugs can be retired upstream while still listed here.",
    lifecycleSlices: ["direct_implementation_tight_edit_test", "runtime_backed_implementation_worker"],
    modelAliases: CODEX_CLI_MODEL_ALIASES,
    phases: ["implementation", "rework"],
    primaryUse: "second implementation and rework worker alongside claude-worker",
    strengths: ["native OpenAI auth, independent of both Anthropic and the Azure foundry", "per-dispatch model and reasoning-effort selection through the CLI's own -m and -c flags", "non-interactive `codex exec` subcommand built for scripted dispatch"],
    supportStatus: "product-owned",
  },
  {
    // Review-only sibling of codex-worker, split for the same first-match reason as
    // claude-review: mcpToolBundlesForDatacoreRoleAgent resolves role skills by FIRST
    // match, so one agent id cannot hold both implementation_worker and review_worker.
    // The split also satisfies assertReviewerIsolation in
    // services/coordinator/src/executor/config.ts, which rejects a review-phase
    // profile targeting the same agent as an implementation-phase profile.
    agentFamily: "codex-review",
    avoidFirstWhen: "the task is implementation or rework rather than a linked review task, or the work under review was produced by codex-worker on the same task",
    cli: "codex",
    defaultModelAlias: "gpt-6-luna",
    handlingRule: "assign to review-phase tasks only; same CLI and auth as codex-worker, only the Runtime role differs",
    inDefaultProfile: true,
    knownIssue: "shares the codex-worker install and provider account, so it can review work its own family produced and it inherits the same Gateway-bypass gap; Coordinator has no same-worker-review guard today",
    lifecycleSlices: ["review_and_critique"],
    modelAliases: CODEX_CLI_MODEL_ALIASES,
    phases: ["review"],
    primaryUse: "formal review and critique on the OpenAI side",
    strengths: ["cross-provider review: can review claude-worker output without sharing its provider account or its failure modes", "keeps review routable without widening MCP tool grants"],
    supportStatus: "product-owned",
  },
  {
    // The official Antigravity CLI uses one CLI family for its selected models.
    // The hosted manifest has no default AgY model, so these identities stay
    // available to the registry without entering the default profile.
    agentFamily: "agy",
    avoidFirstWhen: "the task is review-only (use agy-review)",
    cli: "agy",
    handlingRule: "dispatch through the official `agy` CLI, always pass the registered model alias, and use the bridge's per-dispatch `--effort` mapping (high when task complexity is absent)",
    inDefaultProfile: false,
    knownIssue: "provider-direct, so it bypasses Gateway usage attribution; its supported aliases are pinned to the hosted registry and must be updated there and here together",
    lifecycleSlices: ["direct_implementation_tight_edit_test", "runtime_backed_implementation_worker"],
    modelAliases: AGY_CLI_MODEL_ALIASES,
    phases: ["implementation", "rework"],
    primaryUse: "additional implementation and rework workers via the official Antigravity CLI",
    strengths: ["official `agy` CLI with model selection from the hosted registry", "per-dispatch reasoning effort, defaulting to high when task complexity is absent"],
    supportStatus: "additive-not-default",
  },
  {
    agentFamily: "agy-review",
    avoidFirstWhen: "the task is implementation or rework rather than a linked review task, or the work under review was produced by the same AgY account",
    cli: "agy",
    handlingRule: "assign to review-phase tasks only; use the registered model alias through the official `agy` CLI",
    inDefaultProfile: false,
    knownIssue: "shares the AgY CLI and provider account with agy, so it is not an independent reviewer of its own family's work",
    lifecycleSlices: ["review_and_critique"],
    modelAliases: AGY_CLI_MODEL_ALIASES,
    phases: ["review"],
    primaryUse: "additional formal review workers via the official Antigravity CLI",
    strengths: ["separate review identity and Runtime role", "uses only model aliases registered for the official AgY CLI"],
    supportStatus: "additive-not-default",
  },
] as const satisfies readonly AiWorkerCatalogEntry[];

export function aiWorkerAgentId(agentFamily: string, modelAlias: string): string {
  return `${agentFamily}@${modelAlias}`;
}

export function findAiWorkerByAgentFamily(agentFamily: string): AiWorkerCatalogEntry | undefined {
  return AI_WORKER_CATALOG.find((worker) => worker.agentFamily === agentFamily);
}

export interface AiWorkerRegistryProfile {
  readonly agent_id: string;
  readonly cli: AiWorkerCli;
  readonly model_alias: string;
  readonly phases: readonly AiWorkerPhase[];
}

function registryProfileFor(
  worker: AiWorkerCatalogEntry,
  modelAlias: string,
  phases: readonly AiWorkerPhase[],
): AiWorkerRegistryProfile {
  return {
    agent_id: aiWorkerAgentId(worker.agentFamily, modelAlias),
    cli: worker.cli,
    model_alias: modelAlias,
    phases,
  };
}

export function registryAiWorkerProfiles(): readonly AiWorkerRegistryProfile[] {
  const profiles: AiWorkerRegistryProfile[] = [];
  for (const worker of AI_WORKER_CATALOG) {
    for (const modelAlias of worker.modelAliases) {
      profiles.push(registryProfileFor(worker, modelAlias, worker.phases));
    }
  }
  return profiles;
}

type DefaultProfileWorker = Extract<AiWorkerCatalogEntry, { readonly inDefaultProfile: true }>;

function defaultProfilePhasesFor(worker: DefaultProfileWorker): readonly AiWorkerPhase[] {
  return worker.defaultProfilePhases ?? worker.phases;
}

export function defaultProfileAiWorkerProfiles(): readonly AiWorkerRegistryProfile[] {
  const profiles: AiWorkerRegistryProfile[] = [];
  for (const worker of AI_WORKER_CATALOG) {
    if (!worker.inDefaultProfile) continue;
    profiles.push(registryProfileFor(worker, worker.defaultModelAlias, defaultProfilePhasesFor(worker)));
  }
  return profiles;
}
