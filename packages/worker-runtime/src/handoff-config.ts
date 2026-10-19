import { readPositiveInteger } from "@datacore/lifecycle-vocabulary";
import type { HandoffConfig } from "./handoff-types.ts";

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/** Reads an env var, throws with clear remediation when missing. */
function requireEnv(env: NodeJS.ProcessEnv, name: string): string {
  const raw = env[name];
  if (typeof raw !== "string" || raw.length === 0) {
    throw new Error(
      `Missing required env var ${name}. The auto-handoff orchestrator fails fast on missing config — set ${name} explicitly. No hardcoded default per SSOT rule.`,
    );
  }
  return raw;
}

function requirePositiveIntEnv(env: NodeJS.ProcessEnv, name: string): number {
  const raw = requireEnv(env, name);
  const value = readPositiveInteger(raw);
  if (value === undefined) {
    throw new Error(`${name} must be a positive integer (got ${JSON.stringify(raw)}).`);
  }
  return value;
}

function parseOptionalPositiveInt(raw: string | undefined, name: string): number | null {
  const trimmed = (raw ?? "").trim();
  if (trimmed.length === 0) return null;
  const value = readPositiveInteger(trimmed);
  if (value === undefined) {
    throw new Error(`${name} must be a positive integer when set; got ${JSON.stringify(raw)}.`);
  }
  return value;
}

/**
 * Loads the handoff orchestrator's config from env. All three vars
 * are required; no hardcoded defaults. Exported for tests.
 */
export function loadHandoffConfig(env: NodeJS.ProcessEnv = process.env): HandoffConfig {
  const handoffOutputDirRaw = env.DATACORE_AUTO_HANDOFF_OUTPUT_DIR?.trim();
  const statePathRaw = env.DATACORE_AUTO_HANDOFF_STATE_PATH?.trim();
  return {
    thresholdTokens: requirePositiveIntEnv(env, "DATACORE_WORKER_TOKEN_CHECKPOINT_THRESHOLD"),
    jsonlPath: requireEnv(env, "DATACORE_AUTO_HANDOFF_JSONL_PATH"),
    pollIntervalMs: requirePositiveIntEnv(env, "DATACORE_AUTO_HANDOFF_POLL_INTERVAL_MS"),
    // Optional: when unset the orchestrator runs in callback-only mode.
    handoffOutputDir: handoffOutputDirRaw && handoffOutputDirRaw.length > 0 ? handoffOutputDirRaw : null,
    // Optional: when unset the triggered-set is in-memory only.
    statePath: statePathRaw && statePathRaw.length > 0 ? statePathRaw : null,
    maxTrackedSessions: parseOptionalPositiveInt(
      env.DATACORE_AUTO_HANDOFF_MAX_TRACKED_SESSIONS,
      "DATACORE_AUTO_HANDOFF_MAX_TRACKED_SESSIONS",
    ),
  };
}
