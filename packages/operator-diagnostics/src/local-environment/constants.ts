import {
  defaultProfileAiWorkerProfiles,
  registryAiWorkerProfiles,
  type AiWorkerRegistryProfile,
  type AiWorkerPhase,
} from "@datacore/platform-contracts/ai-worker-catalog";

export const WORKER_REGISTRY_PROFILES = {
  aiTeam: "ai-team",
  defaultModels: "default-models",
  quickstart: "quickstart",
} as const;

export type WorkerRegistryProfile = (typeof WORKER_REGISTRY_PROFILES)[keyof typeof WORKER_REGISTRY_PROFILES];

export const COORDINATOR_ENV_TEMPLATE_DEFAULT_EXECUTOR_CONFIG_PATH = "";
export const COORDINATOR_ENV_TEMPLATE_DEFAULT_PROJECT_SCOPE = "";

type WorkerPhase = Exclude<AiWorkerPhase, "orchestration">;

export interface WorkerRegistryWorker extends Omit<AiWorkerRegistryProfile, "cli" | "phases"> {
  readonly cli: string;
  readonly phases: readonly WorkerPhase[];
}

function isRegistryPhase(phase: AiWorkerPhase): phase is WorkerPhase {
  return phase !== "orchestration";
}

function workerRegistryWorkers(profiles: readonly AiWorkerRegistryProfile[]): readonly WorkerRegistryWorker[] {
  return profiles.map((worker) => ({
    agent_id: worker.agent_id,
    cli: worker.cli,
    model_alias: worker.model_alias,
    phases: worker.phases.filter(isRegistryPhase),
  }));
}

export const AI_TEAM_WORKERS = workerRegistryWorkers(registryAiWorkerProfiles());
export const DEFAULT_PROFILE_WORKERS = workerRegistryWorkers(defaultProfileAiWorkerProfiles());

// Restored from before 82f1859, which removed this profile while
// proofs/full-platform/proof.ts and deploy/compose/executors.quickstart.json
// still depend on it. These are stand-in workers: the quickstart executors
// complete tasks with a script, so no model CLI is involved.
const IMPLEMENTATION_PHASES = ["implementation", "rework"] as const;
const REVIEW_PHASES = ["review"] as const;

export const QUICKSTART_WORKER_IDS = {
  implementation: "worker-main",
  review: "reviewer-main",
  memoryCompression: "memory-compression-worker",
} as const;

export const QUICKSTART_WORKERS: readonly WorkerRegistryWorker[] = [
  {
    agent_id: QUICKSTART_WORKER_IDS.implementation,
    cli: WORKER_REGISTRY_PROFILES.quickstart,
    model_alias: WORKER_REGISTRY_PROFILES.quickstart,
    phases: IMPLEMENTATION_PHASES,
  },
  {
    agent_id: QUICKSTART_WORKER_IDS.review,
    cli: WORKER_REGISTRY_PROFILES.quickstart,
    model_alias: WORKER_REGISTRY_PROFILES.quickstart,
    phases: REVIEW_PHASES,
  },
  {
    agent_id: QUICKSTART_WORKER_IDS.memoryCompression,
    cli: WORKER_REGISTRY_PROFILES.quickstart,
    model_alias: WORKER_REGISTRY_PROFILES.quickstart,
    phases: [],
  },
];

/**
 * Agent id of the compose stand-in reviewer: the `target_agent` of the
 * quickstart-review-worker executor profile
 * (services/coordinator/deploy/compose/executors.quickstart.json).
 * DATACORE_BOOTSTRAP_REVIEWER_AGENT_ID overrides it.
 */
export const BOOTSTRAP_DEFAULT_REVIEWER_AGENT_ID = "reviewer-main";

export const BOOTSTRAP_AGENT_DEFINITIONS = {
  coordinator: {
    scopes: "tasks:read,tasks:write,events:read,events:write,forward_identity",
  },
  worker: {
    scopes: "tasks:write,events:write",
  },
  // The compose stand-in reviewer. It needs its own identity: the Runtime refuses
  // a write whose source differs from the authenticated agent, so a review sent
  // with the worker's token could never record its verdict.
  reviewer: {
    scopes: "tasks:write,events:write",
  },
  gateway: {
    scopes: "events:write,forward_identity",
  },
  caller: {
    scopes: "events:read",
  },
} as const;
