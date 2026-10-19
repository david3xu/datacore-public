import { writeJson } from "../json.ts";
import {
  AI_TEAM_WORKERS,
  DEFAULT_PROFILE_WORKERS,
  QUICKSTART_WORKERS,
  WORKER_REGISTRY_PROFILES,
  type WorkerRegistryProfile,
  type WorkerRegistryWorker,
} from "./constants";

interface WorkerRegistryPayload {
  readonly workers: readonly WorkerRegistryWorker[];
}

const WORKERS_BY_PROFILE = {
  [WORKER_REGISTRY_PROFILES.aiTeam]: AI_TEAM_WORKERS,
  [WORKER_REGISTRY_PROFILES.defaultModels]: DEFAULT_PROFILE_WORKERS,
  [WORKER_REGISTRY_PROFILES.quickstart]: QUICKSTART_WORKERS,
} satisfies Readonly<Record<WorkerRegistryProfile, readonly WorkerRegistryWorker[]>>;

export function workerRegistryPayload(profile: WorkerRegistryProfile = WORKER_REGISTRY_PROFILES.defaultModels): WorkerRegistryPayload {
  return { workers: WORKERS_BY_PROFILE[profile] };
}

export function readWorkerRegistryProfile(value: string | undefined): WorkerRegistryProfile {
  if (value === undefined || value === "" || value === WORKER_REGISTRY_PROFILES.defaultModels) return WORKER_REGISTRY_PROFILES.defaultModels;
  if (value === WORKER_REGISTRY_PROFILES.aiTeam) return WORKER_REGISTRY_PROFILES.aiTeam;
  if (value === WORKER_REGISTRY_PROFILES.quickstart) return WORKER_REGISTRY_PROFILES.quickstart;
  throw new Error(`Unknown worker registry profile: ${value}`);
}

export function writeWorkerFiles(
  registryPath: string,
  presencePath: string,
  profile: WorkerRegistryProfile = WORKER_REGISTRY_PROFILES.defaultModels,
): void {
  writeJson(registryPath, workerRegistryPayload(profile));
  writeJson(presencePath, { contract: "launcher_session_best_effort_v1", workers: [] });
}
