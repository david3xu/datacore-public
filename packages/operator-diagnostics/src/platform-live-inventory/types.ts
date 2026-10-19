import type { OperatorHttpProbeResult } from "../http/probes.ts";
import type {
  RUNTIME_HEALTH_PATH,
  RUNTIME_READY_PATH,
} from "@datacore/runtime-contracts/runtime-http-paths";

export const COMPONENT_NAMES = ["runtime", "coordinator", "gateway", "provider", "bridge"] as const;

export type ComponentName = (typeof COMPONENT_NAMES)[number];
export type ComponentAttemptSource = "configured" | "compose" | "process";
export type ProbePath = typeof RUNTIME_HEALTH_PATH | typeof RUNTIME_READY_PATH | "/healthz";

export interface ComponentAttempt extends OperatorHttpProbeResult {
  readonly source: ComponentAttemptSource;
  readonly path: ProbePath;
}

export interface ComponentSummary {
  readonly base_url: string;
  readonly healthy_url: string | null;
  readonly ok: boolean;
  readonly attempts: readonly ComponentAttempt[];
}

export interface InventorySummary {
  status: "ok" | "degraded";
  checked_at_epoch_seconds: number;
  components: Partial<Record<ComponentName, ComponentSummary>>;
  docker: readonly Record<string, string>[];
  missing_required?: readonly ComponentName[];
}

export interface Options {
  readonly rootDir: string;
  readonly artifactDir: string;
  readonly requireCore: boolean;
  readonly jsonOnly: boolean;
  readonly composeProject: string;
  readonly components: readonly [ComponentName, string][];
}
