import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { RUNTIME_EVENTS_PATH } from "@datacore/runtime-contracts/runtime-http-paths";
import { loadPricingTableFromPath } from "./litellm-cost-middleware.ts";

/**
 * G5, the daily spend band controller (docs/archive/operations/azure-workload-plan.md).
 *
 * Two independent axes, not one pass/fail:
 *
 *   floor gate   passes when totalCents >= floorCents, OR the cutoff hour has
 *                not arrived yet (there's still time in the day to catch up).
 *                Fails only when the cutoff has passed and spend is still
 *                under floor -- that's when the floor keeper is needed.
 *   ceiling      a circuit breaker, not a gate: at or above ceiling, the
 *                floor keeper is suppressed and a decision event is recorded
 *                regardless of what time it is. Being over ceiling trivially
 *                satisfies the floor gate too (ceiling > floor), so a
 *                runaway never reads as a floor failure.
 */

const USAGE_LOG_PATH_VAR = "DATACORE_COST_MIDDLEWARE_USAGE_LOG_PATH";
const FLOOR_VAR = "DATACORE_FOUNDRY_DAILY_SPEND_FLOOR";
const CEILING_VAR = "DATACORE_FOUNDRY_DAILY_SPEND_CEILING";
const CUTOFF_HOUR_VAR = "DATACORE_FOUNDRY_FLOOR_CHECK_CUTOFF_HOUR";
const PRICING_TABLE_PATH_VAR = "DATACORE_PRICING_TABLE_PATH";
const RUNTIME_URL_VAR = "DATACORE_RUNTIME_URL";
const TOKEN_VAR = "DATACORE_TOKEN";
const SOURCE_VAR = "DATACORE_SPEND_BAND_SOURCE";
const PROJECT_VAR = "DATACORE_SPEND_BAND_PROJECT";

export interface SpendBandConfig {
  readonly usageLogPath: string;
  readonly floorCents: number;
  readonly ceilingCents: number;
  readonly cutoffHour: number;
  readonly currency: string;
  readonly now?: Date;
}

export interface SpendBandAssessment {
  readonly totalCents: number;
  readonly floorCents: number;
  readonly ceilingCents: number;
  readonly currency: string;
  readonly cutoffHour: number;
  readonly cutoffPassed: boolean;
  readonly floorGatePassed: boolean;
  readonly ceilingBreached: boolean;
  readonly floorKeeperNeeded: boolean;
  readonly filesScanned: readonly string[];
}

/**
 * Every file that could hold today's records: the live path plus any
 * rotated sibling (named `<path>.<ISO-timestamp>` by
 * rotatedPathFor in litellm-cost-middleware.ts). Rotation is
 * size-triggered, not date-triggered, so a rotated file can span parts
 * of more than one calendar day -- every file has to be scanned and
 * filtered by record timestamp, not just the live one. Reading only the
 * live file is exactly the false-floor-breach failure mode the spec
 * warns about.
 */
function listUsageLogFiles(livePath: string): readonly string[] {
  const dir = dirname(livePath);
  if (!existsSync(dir)) return [];
  const base = basename(livePath);
  return readdirSync(dir)
    .filter((entry) => entry === base || entry.startsWith(`${base}.`))
    .sort()
    .map((entry) => join(dir, entry));
}

function isSameLocalDay(tsIso: string, reference: Date): boolean {
  const recordDate = new Date(tsIso);
  if (Number.isNaN(recordDate.getTime())) return false;
  return (
    recordDate.getFullYear() === reference.getFullYear() &&
    recordDate.getMonth() === reference.getMonth() &&
    recordDate.getDate() === reference.getDate()
  );
}

function sumTodayCostCents(files: readonly string[], reference: Date): number {
  let total = 0;
  for (const file of files) {
    let raw: string;
    try {
      raw = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      let record: unknown;
      try {
        record = JSON.parse(line);
      } catch {
        continue;
      }
      const { ts, cost_cents: costCents } = record as { ts?: unknown; cost_cents?: unknown };
      if (typeof ts !== "string" || typeof costCents !== "number") continue;
      if (!isSameLocalDay(ts, reference)) continue;
      total += costCents;
    }
  }
  return total;
}

export function assessSpendBand(config: SpendBandConfig): SpendBandAssessment {
  const now = config.now ?? new Date();
  const filesScanned = listUsageLogFiles(config.usageLogPath);
  const totalCents = sumTodayCostCents(filesScanned, now);
  const cutoffPassed = now.getHours() >= config.cutoffHour;
  const ceilingBreached = totalCents >= config.ceilingCents;
  const floorGatePassed = totalCents >= config.floorCents || !cutoffPassed;
  const floorKeeperNeeded = cutoffPassed && totalCents < config.floorCents && !ceilingBreached;

  return {
    totalCents,
    floorCents: config.floorCents,
    ceilingCents: config.ceilingCents,
    currency: config.currency,
    cutoffHour: config.cutoffHour,
    cutoffPassed,
    floorGatePassed,
    ceilingBreached,
    floorKeeperNeeded,
    filesScanned,
  };
}

function requireEnv(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key]?.trim();
  if (!value) throw new Error(`${key} is required.`);
  return value;
}

function requirePositiveNumberEnv(env: NodeJS.ProcessEnv, key: string): number {
  const raw = requireEnv(env, key);
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${key} must be a positive number; got ${JSON.stringify(raw)}.`);
  }
  return value;
}

function requireHourEnv(env: NodeJS.ProcessEnv, key: string): number {
  const raw = requireEnv(env, key);
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > 23) {
    throw new Error(`${key} must be an integer 0-23 (local hour); got ${JSON.stringify(raw)}.`);
  }
  return value;
}

export interface RecordDecisionEventArgs {
  readonly runtimeUrl: string;
  readonly token: string;
  readonly source: string;
  readonly project: string;
  readonly content: string;
  readonly metadata: Record<string, unknown>;
}

async function recordDecisionEvent(args: RecordDecisionEventArgs): Promise<void> {
  const url = new URL(RUNTIME_EVENTS_PATH, args.runtimeUrl);
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${args.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      type: "decision",
      project: args.project,
      source: args.source,
      content: args.content,
      context: { metadata: args.metadata },
    }),
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`recording the ceiling-breach decision event failed: HTTP ${response.status} from ${url.pathname}: ${body.slice(0, 500)}`);
  }
}

export interface SpendBandControllerDeps {
  readonly recordDecisionEvent?: (args: RecordDecisionEventArgs) => Promise<void>;
  readonly now?: () => Date;
  readonly stdout?: (message: string) => void;
}

/**
 * Reads the full env contract, runs the assessment, and takes the one
 * concrete action the spec fully names: recording a Runtime decision
 * event on ceiling breach, so a runaway leaves an audit trail rather than
 * only a log line. Runtime credentials are required upfront (not lazily,
 * only once a breach actually happens) so a misconfigured install is
 * caught by a routine run rather than discovered during the one moment
 * it matters.
 *
 * Triggering the floor keeper and applying the degradation levers are
 * named in the spec but neither has a committed, invocable contract yet
 * (no agreed command for "run the floor keeper", no env-var contract for
 * "the degradation levers") -- inventing one here would be scope this
 * function isn't authorized to define. Both states are detected and
 * reported clearly instead of silently no-opped or faked.
 */
export async function spendBandControllerMain(
  env: NodeJS.ProcessEnv = process.env,
  deps: SpendBandControllerDeps = {},
): Promise<number> {
  const stdout = deps.stdout ?? console.log;
  const recordDecision = deps.recordDecisionEvent ?? recordDecisionEvent;
  const now = deps.now ?? (() => new Date());

  const usageLogPath = requireEnv(env, USAGE_LOG_PATH_VAR);
  const floorCents = Math.round(requirePositiveNumberEnv(env, FLOOR_VAR) * 100);
  const ceilingCents = Math.round(requirePositiveNumberEnv(env, CEILING_VAR) * 100);
  const cutoffHour = requireHourEnv(env, CUTOFF_HOUR_VAR);
  const pricingTablePath = requireEnv(env, PRICING_TABLE_PATH_VAR);
  const runtimeUrl = requireEnv(env, RUNTIME_URL_VAR);
  const token = requireEnv(env, TOKEN_VAR);
  const source = requireEnv(env, SOURCE_VAR);
  const project = requireEnv(env, PROJECT_VAR);

  const pricingTable = loadPricingTableFromPath(pricingTablePath);
  if (!pricingTable) {
    throw new Error(`${PRICING_TABLE_PATH_VAR} resolved to no table; G3 (pricing-table-preflight) should have caught this first.`);
  }

  const assessment = assessSpendBand({
    usageLogPath,
    floorCents,
    ceilingCents,
    cutoffHour,
    currency: pricingTable.currency,
    now: now(),
  });

  const fmt = (cents: number): string => `${(cents / 100).toFixed(2)} ${assessment.currency}`;
  stdout(
    `spend band: today ${fmt(assessment.totalCents)}, floor ${fmt(assessment.floorCents)}, ceiling ${fmt(assessment.ceilingCents)}, ` +
      `cutoff hour ${assessment.cutoffHour} (${assessment.cutoffPassed ? "passed" : "not yet"}), ` +
      `${assessment.filesScanned.length} usage-log file(s) scanned.`,
  );

  if (assessment.ceilingBreached) {
    stdout(`CEILING BREACHED: recording a decision event, then STOP -- suppress the floor keeper and apply the degradation levers.`);
    await recordDecision({
      runtimeUrl,
      token,
      source,
      project,
      content: `Foundry daily spend ceiling breached: ${fmt(assessment.totalCents)} >= ${fmt(assessment.ceilingCents)}.`,
      metadata: {
        total_cents: assessment.totalCents,
        ceiling_cents: assessment.ceilingCents,
        floor_cents: assessment.floorCents,
        currency: assessment.currency,
      },
    });
    stdout(
      "ACTION NEEDED (not automated -- no committed lever contract exists yet): " +
        "shift the default alias toward the routine tier, cap DATACORE_LITELLM_DEFAULT_MAX_OUTPUT_TOKENS, " +
        "lower DATACORE_LITELLM_DEFAULT_REASONING_EFFORT. See the Phase 0 throttle section of azure-workload-plan.md.",
    );
    return 1;
  }

  if (assessment.floorKeeperNeeded) {
    const gapCents = assessment.floorCents - assessment.totalCents;
    stdout(
      `BELOW FLOOR AT CUTOFF: ${fmt(gapCents)} short of the floor. ` +
        "ACTION NEEDED (not automated -- no committed floor-keeper task exists yet): " +
        "dispatch doc-graph coverage or an authority-doc drift audit, sized from measured cost per run against the usage log. " +
        "See the Floor keeper sizing section of azure-workload-plan.md.",
    );
    return 1;
  }

  stdout(assessment.cutoffPassed ? "floor gate: ok (spend at or above floor)." : "floor gate: ok (cutoff hour has not arrived yet).");
  return 0;
}
