#!/usr/bin/env bun
import { createHash, timingSafeEqual } from "node:crypto";
import { rmSync } from "node:fs";
import {
  defaultConfig,
  type BridgeConfig,
} from "./config/bridge";
import type { OrchestratorHandle } from "@datacore/worker-runtime/handoff-orchestrator";
import { createComponentLogger } from "@datacore/workspace-tooling/structured-log";
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { appendCoordinationOutcomeEvent } from "@datacore/worker-runtime";
import { loadDispatchIntentPollerConfig } from "./dispatch-intent-poller/config";
import { startDispatchIntentPoller } from "./dispatch-intent-poller/loop";
import type { DispatchPayload } from "./dispatch/types";
import { parseDispatchPayload, requiredPayloadString } from "./dispatch/payload";
import { lookupActiveWorkerSession } from "./workers/session-lifecycle";
import {
  createBridgeHttpServer,
  jsonResponse,
} from "./server/http";
import { gracefulShutdown } from "./server/graceful-shutdown";
import type { GracefulShutdownDeps, GracefulShutdownOutcome } from "./server/graceful-shutdown";
import { startLauncherPresenceHeartbeat } from "./workers/launcher-presence";
import { startOrchestrator } from "./workers/handoff";
import { launchWorker, resolveSessionScope } from "./workers/launch";

const bridgeLog = createComponentLogger("host-worker-bridge");

function requireToken(request: Request, config: BridgeConfig): boolean {
  const authorization = request.headers.get("authorization");
  if (authorization === null) return false;

  // Hash both strings first so the timing-safe comparison always receives
  // fixed-length buffers, even when an invalid token has a different length.
  const supplied = createHash("sha256").update(authorization).digest();
  const expected = createHash("sha256")
    .update(`Bearer ${config.bridgeToken}`)
    .digest();
  return timingSafeEqual(supplied, expected);
}

async function handleDispatch(request: Request, config: BridgeConfig): Promise<Response> {
  if (!requireToken(request, config)) {
    return jsonResponse(401, { error: "unauthorized" });
  }

  let payload: DispatchPayload;
  try {
    payload = parseDispatchPayload(await request.json());
  } catch (error) {
    return jsonResponse(400, { error: `invalid_json: ${errorMessage(error)}` });
  }

  let agentId: string;
  let taskId: string;
  let project: string;
  try {
    agentId = requiredPayloadString(payload, "agent_id");
    taskId = requiredPayloadString(payload, "task_id");
    project = requiredPayloadString(payload, "project");
    requiredPayloadString(payload, "summary");
  } catch (error) {
    return jsonResponse(400, { error: errorMessage(error) });
  }

  const existingMode = payload.session_dispatch_mode;
  if ((existingMode === undefined || existingMode === "new_session") && !payload.external_session_id) {
    // Resolve session scope from the dispatch payload, defaulting by
    // CLI family when the caller did not specify one. See
    // `resolveSessionScope` and `SessionScope` for the design.
    const resolvedScope = resolveSessionScope(agentId, payload.session_scope);
    const found = await lookupActiveWorkerSession(
      agentId,
      taskId,
      project,
      resolvedScope,
      config,
    );
    if (found && typeof found.external_session_id === "string") {
      payload = {
        ...payload,
        external_session_id: found.external_session_id,
        session_dispatch_mode: "resumed",
      };
    }
  }

  try {
    return jsonResponse(202, launchWorker(payload, config));
  } catch (error) {
    return jsonResponse(502, {
      error: errorMessage(error),
      type: error instanceof Error ? error.constructor.name : "Error",
    });
  }
}

/**
 * T7 (0.1.57) — graceful shutdown helper.
 *
 * Sequence:
 *   1. Flip `acceptingNew=false` so the fetch handler starts
 *      rejecting new /dispatch requests with 503.
 *   2. Poll the in-flight counter every pollIntervalMs (default
 *      100ms) until either it reaches 0 OR drainTimeoutMs elapses.
 *   3. Call server.stop(true) to force-close any still-active
 *      connections. With well-behaved workers this is a no-op;
 *      with a stuck worker it cuts losses at the bounded window.
 *
 * The function returns a structured outcome so main() can log
 * whether the drain succeeded cleanly or hit the timeout, and so
 * tests can assert on either branch.
 *
 * Exported for unit testing.
 */
export function createBridgeServer(
  config = defaultConfig,
  orchestratorHandle: OrchestratorHandle | null = null,
): ReturnType<typeof Bun.serve> {
  return createBridgeHttpServer(config, orchestratorHandle, handleDispatch, startLauncherPresenceHeartbeat);
}

export function main(): number {
  // T7 — validate the drain timeout BEFORE binding the listener so a
  // misconfigured env surfaces clearly instead of failing under
  // SIGTERM hours later.
  if (defaultConfig.drainTimeoutMs === undefined) {
    throw new Error(
      "DATACORE_WORKER_BRIDGE_DRAIN_TIMEOUT_MS is required (T7 graceful shutdown). " +
        "Set it explicitly: e.g. =60000 for a 60-second graceful drain, =0 to force-close " +
        "immediately on SIGTERM (pre-0.1.57 behavior). No hardcoded default — operator picks " +
        "based on average worker dispatch duration.",
    );
  }
  if (defaultConfig.runtimeLookupTimeoutSeconds === undefined) {
    throw new Error(
      "DATACORE_RUNTIME_LOOKUP_TIMEOUT_SECONDS is required. Set it explicitly " +
        "(e.g. =2.0 for a 2-second Runtime HTTP lookup budget). No hardcoded default.",
    );
  }
  const drainTimeoutMs: number = defaultConfig.drainTimeoutMs;
  // P0-1: instantiate auto-handoff orchestrator BEFORE the server so
  // P1-6 /metrics can read its state. Opt-in via env — when
  // DATACORE_AUTO_HANDOFF_* envs are unset, returns null and the
  // bridge runs without it (existing installs upgrade silently).
  const orchestratorHandle = startOrchestrator(process.env);
  const server = createBridgeServer(defaultConfig, orchestratorHandle);

  // ADR 0027: pull dispatch. Opt-in and gated on Runtime credentials, so an
  // unconfigured bridge behaves exactly as it does today. All Runtime traffic goes
  // through @datacore/worker-runtime rather than a local fetch, because the bridge
  // must not own Runtime event-API behavior (deployTopology boundary).
  //
  // Outcome events are authored AS the bridge, not forwarded as the target worker.
  // The rationale is recorded in packages/worker-runtime/src/coordination-dispatch.ts:
  // the bridge is asserting its own observation that it spawned a process, the
  // worker has not acted yet, and direct authorship avoids needing the
  // forward_identity scope. Per-worker attribution lives in context.target_agent.
  const dispatchIntentPollerConfig = loadDispatchIntentPollerConfig(process.env);
  const dispatchIntentPoller = startDispatchIntentPoller({
    appendOutcomeEvent: async (input) => {
      await appendCoordinationOutcomeEvent({
        content: input.content,
        context: input.context,
        project: input.project,
        runtimeToken: dispatchIntentPollerConfig.runtimeToken,
        runtimeUrl: dispatchIntentPollerConfig.runtimeUrl,
        source: dispatchIntentPollerConfig.sourceAgentId,
        type: input.type,
      });
    },
    config: dispatchIntentPollerConfig,
    launch: (payload, dispatchOutcomeRecorded) => {
      const spawned = launchWorker(payload as DispatchPayload, defaultConfig, null, {
        dispatchOutcomeRecorded,
      });
      return {
        log_path: spawned?.log_path,
        reasoning_effort: spawned?.reasoning_effort,
        worker_session_id: spawned?.worker_session_id,
      };
    },
  });
  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return; // Idempotent — second SIGTERM force-closes.
    shuttingDown = true;
    bridgeLog.info("shutdown_signal_received", { signal, drain_timeout_ms: drainTimeoutMs });
    // P0-1: stop the orchestrator first — no new handoff triggers
    // should fire during drain. The promise is awaited inside the
    // async shutdown block so we don't leak the polling loop past
    // process exit.
    // ADR 0027: stop pulling before drain, for the same reason the orchestrator
    // stops first. A tick that claims an intent mid-shutdown would spawn a worker
    // this process is about to stop supervising.
    dispatchIntentPoller.stop();
    if (orchestratorHandle) {
      orchestratorHandle.stop();
    }
    void (async (): Promise<void> => {
      try {
        if (orchestratorHandle) {
          await orchestratorHandle.done;
        }
        const outcome = await gracefulShutdown({
          server: server as unknown as GracefulShutdownDeps["server"],
          drainTimeoutMs,
        });
        if (outcome.drained) {
          bridgeLog.info("graceful_shutdown_complete", { elapsed_ms: outcome.elapsedMs });
        } else {
          bridgeLog.error("drain_timeout_force_closed", {
            elapsed_ms: outcome.elapsedMs,
            in_flight_at_close: outcome.inFlightAtClose,
          });
        }
      } catch (e) {
        bridgeLog.error("shutdown_error", {
          detail: errorMessage(e),
        });
      } finally {
        rmSync(defaultConfig.pidFile, { force: true });
        process.exit(0);
      }
    })();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
  bridgeLog.info("listening", { bind: defaultConfig.bind, port: defaultConfig.port });
  return 0;
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    bridgeLog.error("startup_failed", {
      detail: errorMessage(error),
    });
    process.exit(1);
  }
}
