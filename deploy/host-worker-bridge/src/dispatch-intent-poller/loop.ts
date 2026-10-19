import { createComponentLogger } from "@datacore/workspace-tooling/structured-log";
import { pollOnceForDispatchIntent } from "./poll";
import type { DispatchIntentPollerDeps } from "./types";

const log = createComponentLogger("host-worker-bridge");

export function startDispatchIntentPoller(
  deps: DispatchIntentPollerDeps,
): { readonly stop: () => void } {
  if (!deps.config.enabled) {
    log.info("dispatch_intent_poller_disabled", {});
    return { stop: () => undefined };
  }

  log.info("dispatch_intent_poller_started", {
    interval_ms: deps.config.intervalMs,
    project: deps.config.project ?? "all",
  });

  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void pollOnceForDispatchIntent(deps)
      .catch((error: unknown) => {
        log.warn("dispatch_intent_poll_tick_failed", {
          error: error instanceof Error ? error.message : "unknown tick failure",
        });
      })
      .finally(() => {
        running = false;
      });
  }, deps.config.intervalMs);

  return {
    stop: () => {
      clearInterval(timer);
      log.info("dispatch_intent_poller_stopped", {});
    },
  };
}
