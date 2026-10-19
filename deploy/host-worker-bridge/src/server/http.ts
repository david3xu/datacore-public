// Serves the bridge's health, metrics, and dispatch HTTP routes.
import { mkdirSync, writeFileSync } from "node:fs";
import {
  formatPrometheusMetrics,
  type OrchestratorHandle,
  orchestratorHealthPayload,
} from "@datacore/worker-runtime/handoff-orchestrator";
import type { BridgeConfig } from "../config/bridge";

export type DispatchHandler = (request: Request, config: BridgeConfig) => Promise<Response>;
export type PresenceHeartbeatStarter = (config: BridgeConfig) => () => void;

export function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    headers: { "Content-Type": "application/json" },
    status,
  });
}

export function createBridgeHttpServer(
  config: BridgeConfig,
  orchestratorHandle: OrchestratorHandle | null,
  handleDispatch: DispatchHandler,
  startPresenceHeartbeat: PresenceHeartbeatStarter,
): ReturnType<typeof Bun.serve> {
  if (!config.bridgeToken) {
    throw new Error("DATACORE_WORKER_BRIDGE_TOKEN is required");
  }
  mkdirSync(config.stateDir, { recursive: true });
  mkdirSync(config.logDir, { recursive: true });

  // T7 (0.1.57) — track in-flight dispatch requests so graceful
  // shutdown can drain them before force-closing. Counter is
  // incremented in the fetch handler and decremented when the
  // promise the handler returned settles, so cancelled or thrown
  // requests get cleaned up via the .finally() chain.
  let inFlight = 0;
  let acceptingNew = true;
  const trackInflight = <T>(promise: Promise<T>): Promise<T> => {
    inFlight += 1;
    return promise.finally(() => {
      inFlight -= 1;
    });
  };

  const server = Bun.serve({
    fetch(request) {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/health") {
        // Health probe is allowed even during drain so launchd /
        // systemd / compose see the bridge as alive while it
        // finishes its outstanding work.
        // agent_id and poll_enabled are reported so a caller can tell WHICH
        // bridge answered. A process left running from a previous install keeps
        // serving 200 here while holding credentials that install rotated away:
        // it cannot claim a single dispatch intent, and every symptom -- healthy
        // endpoint, tasks claimed, nothing ever dispatched -- reads as an idle
        // fleet. The startup identity check cannot catch it, because a stale
        // process never starts up again. Publishing the identity lets doctor
        // compare what is RUNNING against what the bundle is configured for.
        return jsonResponse(200, {
          ok: acceptingNew,
          service: "host-worker-bridge",
          agent_id: (process.env.DATACORE_WORKER_BRIDGE_AGENT_ID ?? "").trim() || null,
          poll_enabled: (process.env.DATACORE_WORKER_BRIDGE_POLL_ENABLED ?? "").trim() === "true",
          in_flight: inFlight,
          draining: !acceptingNew,
          orchestrator:
            orchestratorHandle === null
              ? null
              : orchestratorHealthPayload(orchestratorHandle.metricsSnapshot()),
        });
      }
      // P1-6 (product-readiness 2026-06-09): Prometheus metrics for
      // the orchestrator. 503 when the orchestrator is not running
      // so a scraper distinguishes "configured-off" from "stale-empty".
      if (request.method === "GET" && url.pathname === "/metrics") {
        if (orchestratorHandle === null) {
          return new Response(
            "# orchestrator not configured (DATACORE_AUTO_HANDOFF_JSONL_PATH unset)\n",
            {
              status: 503,
              headers: { "content-type": "text/plain; version=0.0.4; charset=utf-8" },
            },
          );
        }
        const body = formatPrometheusMetrics(orchestratorHandle.metricsSnapshot());
        return new Response(body, {
          status: 200,
          headers: { "content-type": "text/plain; version=0.0.4; charset=utf-8" },
        });
      }
      if (request.method === "POST" && url.pathname === "/dispatch") {
        if (!acceptingNew) {
          // T7 — bridge is draining. Reject new dispatch with 503
          // (Service Unavailable) so the caller knows to retry the
          // dispatch against a different bridge instance OR back off.
          return jsonResponse(503, {
            error: "draining",
            message: "host-worker-bridge is shutting down; not accepting new dispatch requests",
          });
        }
        return trackInflight(handleDispatch(request, config));
      }
      return jsonResponse(404, { error: "not_found" });
    },
    hostname: config.bind,
    port: config.port,
  });

  // The pid file and the presence heartbeat are claimed only AFTER the bind
  // succeeds. Writing them first meant a bridge that lost the port race still
  // stamped its own pid over a healthy instance's and then exited: the pid file
  // pointed at a corpse while the real bridge kept serving, /health kept
  // answering from the stale process, and start.ts read the dead pid, found it
  // not alive, skipped its stale-instance cleanup and never noticed the live
  // one. A failed restart therefore looked exactly like a successful one.
  writeFileSync(config.pidFile, `${process.pid}\n`, "utf8");
  const stopLauncherPresence = startPresenceHeartbeat(config);

  // Expose the in-flight and accepting-new state to the shutdown
  // helper via a sentinel property. Bun's Server type doesn't carry
  // app-state, so we attach the closure-bound counter as a
  // descriptor that gracefulShutdown reads from.
  Object.defineProperty(server, "__t7_inFlight", { get: () => inFlight, configurable: true });
  Object.defineProperty(server, "__t7_setAccepting", {
    value: (v: boolean) => { acceptingNew = v; },
    configurable: true,
  });

  const originalStop = server.stop.bind(server);
  server.stop = (closeActiveConnections?: boolean) => {
    stopLauncherPresence();
    return originalStop(closeActiveConnections);
  };
  return server;
}
