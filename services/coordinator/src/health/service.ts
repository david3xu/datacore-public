import type { RuntimeClient } from "../runtime/client.js";
import { errorMessageOrFallback } from "@datacore/workspace-tooling/error-message";

export interface ReadinessCheckResult {
  readonly detail?: string;
  readonly ok: boolean;
}

export interface CoordinatorReadinessResult {
  readonly checks: {
    readonly executors: ReadinessCheckResult;
    readonly runtime: ReadinessCheckResult;
  };
  readonly status: "not_ready" | "ready";
}

export class CoordinatorHealthService {
  constructor(
    private readonly runtimeClient: RuntimeClient,
    private readonly executorRegistryStatus: () => ReadinessCheckResult,
  ) {}

  healthPayload(): Record<string, unknown> {
    return {
      service: "datacore-coordinator",
      status: "ok",
    };
  }

  async readiness(): Promise<CoordinatorReadinessResult> {
    const executors = this.executorRegistryStatus();
    let runtime: ReadinessCheckResult;

    try {
      await this.runtimeClient.listRunnableTasks();
      runtime = { ok: true };
    } catch (error) {
      runtime = {
        detail: errorMessageOrFallback(error, "unknown error").trim() || "unknown error",
        ok: false,
      };
    }

    return {
      checks: {
        executors,
        runtime,
      },
      status: executors.ok && runtime.ok ? "ready" : "not_ready",
    };
  }
}
