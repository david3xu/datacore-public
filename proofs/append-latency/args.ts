import type { ProofOptions } from "./types";

const RUNTIME_URL_VAR = "DATACORE_RUNTIME_URL";
const TOKEN_VAR = "DATACORE_TOKEN";
const SOURCE_VAR = "DATACORE_PROOF_SOURCE";
const PROOF_PROJECT_VAR = "DATACORE_PROOF_LATENCY_PROJECT";
const SAMPLE_COUNT_VAR = "DATACORE_PROOF_LATENCY_SAMPLE_COUNT";
const PASS_UNDER_MS_VAR = "DATACORE_PROOF_LATENCY_PASS_UNDER_MS";
const NOGO_AT_MS_VAR = "DATACORE_PROOF_LATENCY_NOGO_AT_MS";

// Clearly synthetic, never a real project, so probe events are trivially
// identifiable and excludable wherever they land.
const DEFAULT_PROJECT = "g7-append-latency-probe";
const DEFAULT_SAMPLE_COUNT = 20;
// Calibrated for the co-located steady state (Phase 2 onward: Runtime and
// Postgres in the same region). Do not apply these to a Phase 1 run --
// Runtime local, Postgres hosted crosses a WAN link Phase 2 removes, so a
// Phase 1 measurement against these thresholds will correctly read no-go for
// a topology nothing intends to keep. Pass "" explicitly for a Phase 1 run to
// record without a verdict; see proof.ts's module comment.
const DEFAULT_PASS_UNDER_MS = 50;
const DEFAULT_NOGO_AT_MS = 150;

function readArg(argv: readonly string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  if (i === -1) return undefined;
  const v = argv[i + 1];
  if (!v || v.startsWith("--")) throw new Error(`${name} requires a value.`);
  return v;
}

/** Empty string, on the flag or the env var, explicitly disables the threshold. */
function readThresholdMs(
  argv: readonly string[],
  flag: string,
  envVar: string,
  defaultValue: number,
): number | null {
  const raw = readArg(argv, flag) ?? process.env[envVar];
  if (raw === "") return null;
  if (raw === undefined) return defaultValue;
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`${flag} or ${envVar} must be a non-negative number of milliseconds, got "${raw}".`);
  }
  return parsed;
}

export function parseOptions(argv: readonly string[]): ProofOptions {
  const runtimeUrl = readArg(argv, "--runtime-url") ?? process.env[RUNTIME_URL_VAR];
  const token = readArg(argv, "--token") ?? process.env[TOKEN_VAR];
  const source = readArg(argv, "--source") ?? process.env[SOURCE_VAR];
  const project = readArg(argv, "--project") ?? process.env[PROOF_PROJECT_VAR] ?? DEFAULT_PROJECT;
  const sampleCountRaw = readArg(argv, "--sample-count") ?? process.env[SAMPLE_COUNT_VAR];
  const sampleCount = sampleCountRaw ? Number.parseInt(sampleCountRaw, 10) : DEFAULT_SAMPLE_COUNT;

  if (!runtimeUrl) {
    throw new Error(
      `--runtime-url or ${RUNTIME_URL_VAR} is required. It must point at a Runtime instance ` +
        "configured against the target being measured -- this proof does not start Runtime itself.",
    );
  }
  if (!token) {
    throw new Error(`--token or ${TOKEN_VAR} is required to append events.`);
  }
  if (!source) {
    throw new Error(
      `--source or ${SOURCE_VAR} is required and must equal the agent identity --token was issued for; ` +
        "Runtime rejects an event whose source does not match the authenticated caller.",
    );
  }
  if (!Number.isInteger(sampleCount) || sampleCount < 1) {
    throw new Error(`--sample-count or ${SAMPLE_COUNT_VAR} must be a positive integer.`);
  }

  const passUnderMs = readThresholdMs(argv, "--pass-under-ms", PASS_UNDER_MS_VAR, DEFAULT_PASS_UNDER_MS);
  const noGoAtMs = readThresholdMs(argv, "--nogo-at-ms", NOGO_AT_MS_VAR, DEFAULT_NOGO_AT_MS);
  if ((passUnderMs === null) !== (noGoAtMs === null)) {
    throw new Error(
      "--pass-under-ms and --nogo-at-ms must both be set or both be explicitly empty; a half-configured " +
        "threshold has no defined verdict.",
    );
  }

  return { noGoAtMs, passUnderMs, project, runtimeUrl, sampleCount, source, token };
}
