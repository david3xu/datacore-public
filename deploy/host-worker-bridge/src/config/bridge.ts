// Loads host-worker bridge settings and validates environment configuration.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseProjectWorkspaces } from "@datacore/workspace-tooling/project-workspaces";
import { expandHomePath } from "@datacore/workspace-tooling/paths";

export interface BridgeConfig {
  readonly bind: string;
  readonly bridgeToken: string;
  readonly cliWorkerRoot: string;
  readonly legacyDispatchScript?: string;
  readonly logDir: string;
  readonly pidFile: string;
  readonly port: number;
  readonly presenceHeartbeatIntervalSeconds: number;
  readonly presencePath: string;
  readonly presenceStaleAfterSeconds: number;
  readonly presenceUpdater: string;
  readonly projectWorkspaces: Readonly<Record<string, string>>;
  readonly runtimeLookupTimeoutSeconds?: number;
  readonly runtimeToken?: string;
  readonly runtimeUrl?: string;
  /**
   * Filesystem path to the bun script that writes a
   * `worker_session(state="closed")` event to Runtime when a worker
   * subprocess exits. The bridge wrapper invokes it from its cleanup
   * trap — but only when an `external_session_id` is known (resumed
   * sessions). For new sessions the bridge never sees the worker
   * thread id, so the close event still has to be written by the
   * worker itself via the prompt's session-capture step. Resolved
   * from `DATACORE_WORKER_SESSION_CLOSE_HELPER`; defaults to the
   * shipped helper at
   * `deploy/local-edition/support/close-worker-session.ts`.
   */
  readonly sessionCloseHelper: string;
  readonly stateDir: string;
  readonly workerRegistryPath: string;
  /**
   * T7 (0.1.57) — bounded drain window for graceful shutdown.
   *
   * When the bridge receives SIGTERM/SIGINT it stops accepting new
   * dispatch requests and waits up to drainTimeoutMs for in-flight
   * worker dispatches to complete before forcibly closing the HTTP
   * server. Without this window, SIGTERM under launchd / systemd /
   * docker compose healthcheck kills in-flight workers mid-stream.
   *
   * Operator must set DATACORE_WORKER_BRIDGE_DRAIN_TIMEOUT_MS
   * explicitly; there is NO hardcoded default. A value of 0 means
   * "force-close immediately on SIGTERM" (the pre-0.1.57 behavior).
   * Recommended range: 30000–120000 (30s to 2min) depending on
   * average worker dispatch duration.
   *
   * Field is optional in the type (so `defaultConfig` can load
   * without env set, e.g. during unit-test imports), but main()
   * fails fast before binding the listener if it's missing.
   */
  readonly drainTimeoutMs?: number;
  /**
   * Depth (in commits) for the `git diff --name-only HEAD~N..HEAD` lookup
   * that drives the workspace-hints prompt fragment (Lever D from the
   * token-spend roadmap). Opt-in: when unset the feature is off and no
   * git invocation happens at dispatch time. When set, must be a positive
   * integer — anything else throws at parse time per the project's
   * no-fallback-chain / no-hardcoded-default config discipline.
   * Source env: `DATACORE_WORKER_WORKSPACE_HINT_DIFF_DEPTH`.
   */
  readonly workspaceHintDiffDepth?: number;
}

const workspaceRoot = resolve(import.meta.dir, "../../../..");

const defaultLocalRuntimeDataDir = join(homedir(), ".datacore-local", "runtime");
const runtimeDataDir = process.env.DATACORE_HOME?.trim()
  ? join(expandHomePath(process.env.DATACORE_HOME.trim()), "runtime")
  : existsSync(defaultLocalRuntimeDataDir)
    ? defaultLocalRuntimeDataDir
    : expandHomePath(process.env.DATACORE_RUNTIME_DATA_DIR?.trim() || join(workspaceRoot, "deploy/compose/runtime-data"));

/**
 * Where the bridge keeps its pid file, run logs and session state.
 *
 * Defaults under DATACORE_HOME, NOT inside the bundle. The bundle directory is
 * overwritten wholesale on every upgrade, so a bundle-internal default silently
 * destroys the worker session logs on the next install -- and those logs are the
 * raw evidence of what each agent did. DATACORE_HOME is the operator's data
 * directory and survives.
 */
function defaultBridgeStateDir(): string {
  const home = process.env.DATACORE_HOME?.trim();
  if (home) return expandHomePath(join(home, "host-worker-bridge"));
  return join(workspaceRoot, "deploy/compose/host-worker-bridge");
}

export const defaultConfig: BridgeConfig = {
  bind: process.env.DATACORE_WORKER_BRIDGE_BIND?.trim() || "0.0.0.0",
  bridgeToken: process.env.DATACORE_WORKER_BRIDGE_TOKEN?.trim() || "",
  cliWorkerRoot: expandHomePath(process.env.DATACORE_CLI_WORKER_ROOT?.trim() || workspaceRoot),
  legacyDispatchScript: process.env.DATACORE_LEGACY_DISPATCH_SCRIPT?.trim()
    ? expandHomePath(process.env.DATACORE_LEGACY_DISPATCH_SCRIPT.trim())
    : undefined,
  logDir: join(
    expandHomePath(process.env.DATACORE_WORKER_BRIDGE_STATE_DIR?.trim() || defaultBridgeStateDir()),
    "runs",
  ),
  pidFile: join(
    expandHomePath(process.env.DATACORE_WORKER_BRIDGE_STATE_DIR?.trim() || defaultBridgeStateDir()),
    "host-worker-bridge.pid",
  ),
  port: Number.parseInt(process.env.DATACORE_WORKER_BRIDGE_PORT || "43196", 10),
  presenceHeartbeatIntervalSeconds: Number.parseInt(process.env.DATACORE_WORKER_PRESENCE_HEARTBEAT_INTERVAL_SECONDS || "10", 10),
  presencePath: expandHomePath(process.env.DATACORE_WORKER_PRESENCE_PATH?.trim() || join(runtimeDataDir, "worker-presence.json")),
  presenceStaleAfterSeconds: Number.parseInt(process.env.DATACORE_WORKER_PRESENCE_STALE_AFTER_SECONDS || "120", 10),
  presenceUpdater: expandHomePath(process.env.DATACORE_WORKER_PRESENCE_UPDATER?.trim() || join(workspaceRoot, "deploy/local-edition/support/update-worker-presence.ts")),
  projectWorkspaces: parseProjectWorkspaces(process.env.DATACORE_WORKER_PROJECT_WORKSPACES),
  runtimeLookupTimeoutSeconds: parseRuntimeLookupTimeoutSeconds(
    process.env.DATACORE_RUNTIME_LOOKUP_TIMEOUT_SECONDS,
  ),
  runtimeToken: process.env.DATACORE_RUNTIME_BEARER_TOKEN?.trim() || undefined,
  runtimeUrl: process.env.DATACORE_RUNTIME_URL?.trim().replace(/\/+$/, "") || undefined,
  sessionCloseHelper: expandHomePath(process.env.DATACORE_WORKER_SESSION_CLOSE_HELPER?.trim() || join(workspaceRoot, "deploy/local-edition/support/close-worker-session.ts")),
  stateDir: expandHomePath(process.env.DATACORE_WORKER_BRIDGE_STATE_DIR?.trim() || defaultBridgeStateDir()),
  workerRegistryPath: expandHomePath(process.env.DATACORE_WORKER_REGISTRY_PATH?.trim() || join(runtimeDataDir, "worker-registry.json")),
  workspaceHintDiffDepth: parseWorkspaceHintDiffDepth(process.env.DATACORE_WORKER_WORKSPACE_HINT_DIFF_DEPTH),
  // T7 (0.1.57) — drain window in ms. Optional at module load time
  // (so tests can import defaultConfig without setting the env),
  // but main() requires it before binding the listener.
  drainTimeoutMs: parseDrainTimeoutMs(process.env.DATACORE_WORKER_BRIDGE_DRAIN_TIMEOUT_MS),
};

/**
 * Shared reader for DATACORE_RUNTIME_LOOKUP_TIMEOUT_SECONDS.
 * Returns undefined when unset so module-load config (defaultConfig) and
 * unit tests can import without env; main() fails loud before bind.
 */
export function parseRuntimeLookupTimeoutSeconds(
  raw: string | undefined,
): number | undefined {
  const trimmed = (raw ?? "").trim();
  if (trimmed === "") return undefined;
  const seconds = Number.parseFloat(trimmed);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error(
      `DATACORE_RUNTIME_LOOKUP_TIMEOUT_SECONDS must be a positive number (got ${JSON.stringify(trimmed)}).`,
    );
  }
  return seconds;
}

export function runtimeLookupTimeoutSecondsFrom(env: NodeJS.ProcessEnv): number {
  const seconds = parseRuntimeLookupTimeoutSeconds(
    env.DATACORE_RUNTIME_LOOKUP_TIMEOUT_SECONDS,
  );
  if (seconds === undefined) {
    throw new Error(
      "DATACORE_RUNTIME_LOOKUP_TIMEOUT_SECONDS is required. Set it explicitly " +
        "(e.g. =2.0 for a 2-second Runtime HTTP lookup budget). No hardcoded default.",
    );
  }
  return seconds;
}

/**
 * T7 (0.1.57) — parses DATACORE_WORKER_BRIDGE_DRAIN_TIMEOUT_MS.
 * Returns undefined when unset (deferred validation in main()).
 * Throws when set to something non-integer-or-negative so a
 * misconfigured env never silently degrades to no-drain.
 *
 * Accepts 0 (force-close immediately on SIGTERM, the pre-0.1.57
 * behavior) up through arbitrary positive integers.
 */
export function parseDrainTimeoutMs(raw: string | undefined): number | undefined {
  const trimmed = (raw ?? "").trim();
  if (trimmed === "") return undefined;
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(
      `DATACORE_WORKER_BRIDGE_DRAIN_TIMEOUT_MS must be a non-negative integer (got ${JSON.stringify(trimmed)}).`,
    );
  }
  return n;
}

/**
 * Parses the workspace-hint diff depth env var. Lever D from the token-
 * spend roadmap. Three valid states:
 *
 *   - `undefined` / unset      -> feature off, returns undefined
 *   - positive integer string  -> returns the parsed number
 *   - anything else            -> throws (no fallback chain, no
 *                                 hardcoded default — operator must
 *                                 either set a valid positive integer
 *                                 or leave the var unset)
 *
 * The throw-on-invalid posture matches the project's config discipline:
 * silent fallback to a default would hide misconfiguration; an empty
 * string explicitly disables the feature (treated same as unset).
 */
export function parseWorkspaceHintDiffDepth(raw: string | undefined): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed === "") {
    return undefined;
  }
  if (!/^[1-9][0-9]*$/.test(trimmed)) {
    throw new Error(
      `DATACORE_WORKER_WORKSPACE_HINT_DIFF_DEPTH must be a positive integer when set; got: ${JSON.stringify(raw)}`,
    );
  }
  return Number.parseInt(trimmed, 10);
}
