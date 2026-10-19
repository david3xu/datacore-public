import { log } from "../platform/logging/index.js";
import { RuntimeClientError } from "@datacore/runtime-client";
import {
  RuntimeClient,
  type ClaimTaskInput,
  type GetTaskTeamStateInput,
  type ListEventsInput,
  type ListTasksInput,
  type RuntimeEventEnvelope,
  type RuntimeTask,
  type RuntimeTaskClaim,
  type RuntimeTaskTeamState,
  type StartTaskInput,
  type UpdateTaskInput,
  type WarmStartInput,
  type WarmStartResponse,
} from "../runtime/client.js";

export interface ClaimAttempt {
  readonly lease?: RuntimeTaskClaim;
  readonly outcome: "claimed" | "busy";
}

export interface ReleaseAttempt {
  readonly lease?: RuntimeTaskClaim;
  readonly outcome: "inactive" | "released";
}

interface TaskClaimerOptions {
  readonly now?: () => Date;
}

export class LeaseExpiredError extends Error {
  constructor(
    readonly taskId: string,
    readonly project: string,
  ) {
    super(
      `Lease for task "${taskId}" in project "${project}" expired and could not be reacquired.`,
    );
    this.name = "LeaseExpiredError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class TaskClaimer {
  private readonly now: () => Date;

  constructor(
    private readonly runtimeClient: RuntimeClient,
    options: TaskClaimerOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
  }

  isExpired(lease: RuntimeTaskClaim, at: Date = this.now()): boolean {
    return new Date(lease.expiresAt).getTime() <= at.getTime();
  }

  async claimTask(input: ClaimTaskInput): Promise<ClaimAttempt> {
    try {
      const lease = await this.runtimeClient.claimTask(input);
      log.info("task_claim_acquired", {
        expires_at: lease.expiresAt,
        lease_id: lease.leaseId,
        project: lease.project,
        task_id: lease.taskId,
      });
      return {
        lease,
        outcome: "claimed",
      };
    } catch (error) {
      if (error instanceof RuntimeClientError && error.status === 409) {
        log.debug("task_claim_busy", {
          project: input.project,
          task_id: input.taskId,
        });
        return {
          outcome: "busy",
        };
      }

      throw error;
    }
  }

  async getTaskTeamState(input: GetTaskTeamStateInput): Promise<RuntimeTaskTeamState> {
    return await this.runtimeClient.getTaskTeamState(input);
  }

  async updateTask(input: UpdateTaskInput): Promise<RuntimeEventEnvelope> {
    return await this.runtimeClient.updateTask(input);
  }

  async startTask(input: StartTaskInput): Promise<RuntimeEventEnvelope> {
    return await this.runtimeClient.startTask(input);
  }

  async listEvents(input: ListEventsInput = {}): Promise<readonly RuntimeEventEnvelope[]> {
    return await this.runtimeClient.listEvents(input);
  }

  async listTasks(input: ListTasksInput = {}): Promise<readonly RuntimeTask[]> {
    return await this.runtimeClient.listTasks(input);
  }

  async warmStart(input: WarmStartInput): Promise<WarmStartResponse> {
    return await this.runtimeClient.warmStart(input);
  }

  async ensureActiveClaim(
    lease: RuntimeTaskClaim,
    input: Omit<ClaimTaskInput, "project" | "taskId"> = {},
  ): Promise<RuntimeTaskClaim> {
    if (!this.isExpired(lease)) {
      return lease;
    }

    const result = await this.claimTask({
      leaseSeconds: input.leaseSeconds,
      project: lease.project,
      taskId: lease.taskId,
    });
    if (result.outcome === "claimed" && result.lease) {
      return result.lease;
    }

    throw new LeaseExpiredError(lease.taskId, lease.project);
  }

  async releaseClaim(lease: RuntimeTaskClaim): Promise<ReleaseAttempt> {
    try {
      const releasedLease = await this.runtimeClient.releaseTaskClaim({
        leaseId: lease.leaseId,
        project: lease.project,
        taskId: lease.taskId,
      });
      log.info("task_claim_released", {
        lease_id: releasedLease.leaseId,
        project: releasedLease.project,
        released_at: releasedLease.releasedAt,
        task_id: releasedLease.taskId,
      });
      return {
        lease: releasedLease,
        outcome: "released",
      };
    } catch (error) {
      if (error instanceof RuntimeClientError && error.status === 404) {
        log.debug("task_claim_inactive_on_release", {
          lease_id: lease.leaseId,
          project: lease.project,
          task_id: lease.taskId,
        });
        return {
          outcome: "inactive",
        };
      }

      throw error;
    }
  }
}
