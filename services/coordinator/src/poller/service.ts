import { errorMessageOrFallback } from "@datacore/workspace-tooling/error-message";
import { log } from "../platform/logging/index.js";
import type { RuntimeTask } from "../runtime/client.js";
import type { RuntimeClient } from "../runtime/client.js";

export interface PollerSnapshot {
  readonly consecutiveFailures: number;
  readonly lastCandidateCount: number;
  readonly lastError?: string;
  readonly lastPollCompletedAt?: string;
  readonly lastPollStartedAt?: string;
  readonly nextDelayMs: number;
  readonly running: boolean;
}

export interface PollerTick {
  readonly at: string;
  readonly tasks: readonly RuntimeTask[];
}

interface PollerOptions {
  readonly intervalMs: number;
  readonly maxBackoffMs: number;
  readonly onTick?: (tick: PollerTick) => void | Promise<void>;
}

export class TaskPoller {
  private consecutiveFailures = 0;
  private lastCandidateCount = 0;
  private lastError?: string;
  private lastPollCompletedAt?: string;
  private lastPollStartedAt?: string;
  private activeCycle?: Promise<void>;
  private nextDelayMs: number;
  private running = false;
  private timer?: Timer;

  constructor(
    private readonly runtimeClient: RuntimeClient,
    private readonly options: PollerOptions,
  ) {
    this.nextDelayMs = options.intervalMs;
  }

  snapshot(): PollerSnapshot {
    return {
      consecutiveFailures: this.consecutiveFailures,
      lastCandidateCount: this.lastCandidateCount,
      lastError: this.lastError,
      lastPollCompletedAt: this.lastPollCompletedAt,
      lastPollStartedAt: this.lastPollStartedAt,
      nextDelayMs: this.nextDelayMs,
      running: this.running,
    };
  }

  async pollOnce(): Promise<readonly RuntimeTask[]> {
    this.lastPollStartedAt = new Date().toISOString();
    try {
      const tasks = await this.runtimeClient.listRunnableTasks();
      this.consecutiveFailures = 0;
      this.lastCandidateCount = tasks.length;
      this.lastError = undefined;
      this.lastPollCompletedAt = new Date().toISOString();
      this.nextDelayMs = this.options.intervalMs;
      log.debug("poller_tick_ok", {
        candidate_count: tasks.length,
      });
      if (this.options.onTick) {
        await this.options.onTick({
          at: this.lastPollCompletedAt,
          tasks,
        });
      }
      return tasks;
    } catch (error) {
      this.consecutiveFailures += 1;
      this.lastCandidateCount = 0;
      this.lastError = errorMessageOrFallback(error, "unknown poller failure");
      this.lastPollCompletedAt = new Date().toISOString();
      this.nextDelayMs = Math.min(
        this.options.maxBackoffMs,
        this.options.intervalMs * 2 ** this.consecutiveFailures,
      );
      log.warn("poller_tick_failed", {
        consecutive_failures: this.consecutiveFailures,
        error: this.lastError,
        next_delay_ms: this.nextDelayMs,
      });
      throw error;
    }
  }

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;

    const run = async (): Promise<void> => {
      if (!this.running) {
        return;
      }
      try {
        await this.pollOnce();
      } catch {
        // Snapshot/logging already capture the failure.
      }
      if (!this.running) {
        return;
      }
      this.timer = setTimeout(() => {
        this.activeCycle = run();
      }, this.nextDelayMs);
    };

    this.activeCycle = run();
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    await this.activeCycle;
  }
}
