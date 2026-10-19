import { join } from "node:path";
import { readShellEnvFileOrEmpty } from "@datacore/workspace-tooling/env-file";
import type { CheckResult, HttpFetch } from "./types";

// ───────────────────────────────────────────────────────────────────
// Bridge HTTP health
// ───────────────────────────────────────────────────────────────────

export async function checkBridgeHealth(spec: {
  readonly bridgeHealthUrl: string;
  readonly httpFetch: HttpFetch;
}): Promise<CheckResult> {
  try {
    const response = await spec.httpFetch(spec.bridgeHealthUrl, { method: "GET", timeoutMs: 3000 });
    if (response.status === 200) {
      return {
        name: "bridge:health",
        status: "ok",
        detail: `${spec.bridgeHealthUrl} returned 200`,
      };
    }
    return {
      name: "bridge:health",
      status: "fail",
      detail: `${spec.bridgeHealthUrl} returned ${response.status}`,
      remediation: "restart host-worker-bridge via start-host-worker-bridge.sh",
    };
  } catch (error) {
    return {
      name: "bridge:health",
      status: "fail",
      detail: `${spec.bridgeHealthUrl} unreachable: ${(error as Error).message}`,
      remediation: "start host-worker-bridge via start-host-worker-bridge.sh",
    };
  }
}

/**
 * Is the bridge that ANSWERED the one this bundle is configured for?
 *
 * `bridge:health` proves something is listening and `host-worker-bridge:token_runtime`
 * proves the credential in the FILE is valid. Neither proves the running process is
 * using that file. A bridge left over from a previous install keeps serving 200 while
 * holding credentials the reinstall rotated away: it claims no dispatch intent, and
 * the symptoms -- healthy endpoint, tasks claimed, nothing dispatched -- are
 * indistinguishable from an idle fleet. The startup identity check cannot catch it,
 * because a stale process never starts up again.
 *
 * Cost one live proof run to diagnose. The bridge publishes `agent_id` on /health so
 * this can compare what is running against what is configured.
 */
export async function checkBridgeRunningIdentity(spec: {
  readonly bridgeHealthUrl: string;
  readonly bundleDir: string;
  readonly httpFetch: HttpFetch;
}): Promise<CheckResult> {
  const name = "bridge_dispatch:running_identity";
  const configured = (readShellEnvFileOrEmpty(join(spec.bundleDir, ".env")).DATACORE_WORKER_BRIDGE_AGENT_ID ?? "").trim();
  if (!configured) {
    return { name, status: "skip", detail: "DATACORE_WORKER_BRIDGE_AGENT_ID is unset; bridge_dispatch:poller already reports this." };
  }
  let reported: unknown;
  try {
    const response = await spec.httpFetch(spec.bridgeHealthUrl, { method: "GET", timeoutMs: 3000 });
    if (response.status !== 200) {
      return { name, status: "skip", detail: `bridge did not answer 200; bridge:health already reports this.` };
    }
    reported = (JSON.parse(response.body) as { agent_id?: unknown }).agent_id;
  } catch (error) {
    return { name, status: "skip", detail: `bridge health body unreadable: ${(error as Error).message}` };
  }
  if (typeof reported !== "string" || !reported.trim()) {
    return {
      name,
      status: "fail",
      detail: "The running bridge does not report an agent_id, so it predates this bundle and may hold rotated credentials.",
      remediation: "Restart it: ./stop-host-worker-bridge.sh && ./start-host-worker-bridge.sh",
    };
  }
  if (reported.trim() !== configured) {
    return {
      name,
      status: "fail",
      detail: `The running bridge reports ${reported.trim()} but this bundle is configured for ${configured}; a stale process is holding the port.`,
      remediation: "Restart it: ./stop-host-worker-bridge.sh && ./start-host-worker-bridge.sh",
    };
  }
  return { name, status: "ok", detail: `Running bridge identity matches the bundle (${configured}).` };
}
