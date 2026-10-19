/**
 * Test preload: keep tests off live deployments.
 *
 * Several modules build their configuration once, at import time, from the
 * process environment (the host worker bridge's defaultConfig reads
 * DATACORE_RUNTIME_URL and DATACORE_RUNTIME_BEARER_TOKEN). A test that starts
 * a background publisher without passing its own config therefore talks to
 * whatever Runtime the developer's shell points at. On 2026-09-24 the bridge
 * suite, run from a shell pointed at the hosted dcp2 Runtime, sent real
 * POST /api/v1/worker-fleet-state requests to production on every run; they
 * were refused only because the token was not valid there. Two dashboard
 * tests failed on the same machine for the same reason.
 *
 * This file runs before any test module loads (bunfig.toml [test] preload) and
 * removes the variables that aim a process at a live deployment. Tests that
 * need a Runtime set their own local URL.
 *
 * Deliberate live runs -- the opt-in Local Edition e2e suite, for example --
 * set DATACORE_TEST_ALLOW_LIVE_ENV=1 to keep the environment as it is.
 */

export const LIVE_DEPLOYMENT_ENV_VARS = Object.freeze([
  "DATACORE_RUNTIME_URL",
  "DATACORE_RUNTIME_BEARER_TOKEN",
  "DATACORE_HTTP_API_KEY",
  "DATACORE_HTTP_DEV_FALLBACK_KEY",
  "DATACORE_WORKER_BRIDGE_URL",
  "DATACORE_WORKER_BRIDGE_TOKEN",
  "WORKER_RUNTIME_URL",
  "WORKER_RUNTIME_TOKEN",
  "DATACORE_GATEWAY_URL",
  "DATACORE_GATEWAY_API_KEY",
] as const);

export function isolateFromLiveDeployments(env: NodeJS.ProcessEnv = process.env): readonly string[] {
  if (env.DATACORE_TEST_ALLOW_LIVE_ENV === "1") {
    return [];
  }
  const removed: string[] = [];
  for (const name of LIVE_DEPLOYMENT_ENV_VARS) {
    if (env[name] !== undefined) {
      delete env[name];
      removed.push(name);
    }
  }
  return removed;
}

isolateFromLiveDeployments();
