import { sleep as delay } from "@datacore/workspace-tooling/time";

// Drains in-flight HTTP work before closing the bridge server.
export interface GracefulShutdownOutcome {
  readonly drained: boolean;
  readonly inFlightAtClose: number;
  readonly elapsedMs: number;
}

export interface GracefulShutdownDeps {
  readonly server: { stop: (closeActive?: boolean) => void } & Record<string, unknown>;
  readonly drainTimeoutMs: number;
  readonly pollIntervalMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

export async function gracefulShutdown(deps: GracefulShutdownDeps): Promise<GracefulShutdownOutcome> {
  const sleep = deps.sleep ?? delay;
  const now = deps.now ?? (() => Date.now());
  // T7 — poll interval defaults to a reasonable cadence but stays
  // operator-overridable for tests that want fast polling.
  const pollIntervalMs = deps.pollIntervalMs ?? 100;
  const setAccepting = deps.server.__t7_setAccepting as ((v: boolean) => void) | undefined;
  const inFlightOf = (): number => {
    const v = deps.server.__t7_inFlight;
    return typeof v === "number" ? v : 0;
  };

  // 1. Stop accepting new requests.
  if (setAccepting) setAccepting(false);

  // 2. Drain — short-circuit when drainTimeoutMs is 0 (pre-0.1.57
  //    force-close behavior), otherwise poll until in-flight reaches
  //    zero or the bounded window elapses.
  const startedAt = now();
  if (deps.drainTimeoutMs > 0) {
    while (inFlightOf() > 0 && now() - startedAt < deps.drainTimeoutMs) {
      await sleep(pollIntervalMs);
    }
  }
  const elapsedMs = now() - startedAt;
  const inFlightAtClose = inFlightOf();
  const drained = inFlightAtClose === 0;

  // 3. Force-close any still-active connections. After drain this is
  //    a no-op for the common case; for the timeout case it cuts
  //    losses on a stuck worker.
  deps.server.stop(true);
  return { drained, inFlightAtClose, elapsedMs };
}
