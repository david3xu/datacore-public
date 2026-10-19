// Doctor-as-gate logic. Called by install-datacore-local.ts as the
// final step of `installLocalEdition` and isolated here so it can be
// tested without standing up the full install side-effect surface
// (docker, file writes, token minting, container recreation).
//
// Contract:
//   - Default behavior: run datacore doctor against the bundle. If any
//     check FAILs, throw an Error whose message names the failure count
//     and points operators at the report (which has already been
//     written to stdout above the throw) plus the bypass env var.
//   - Escape hatch: when DATACORE_LOCAL_EDITION_SKIP_DOCTOR_GATE=1 in
//     the env passed in (or process.env by default), the gate is
//     bypassed and a warning is logged. The bypass path is intended
//     for debugging scenarios where doctor cannot yet verify the
//     install (e.g. an operator running a partial config for a
//     one-off experiment).
//
// Verification-gap fix roadmap step 5 — the "doctor as gate" piece.
// The full transactional staging + atomic swap + rollback shape from
// the roadmap is a follow-up. The gate alone closes the most common
// failure surface: silently shipping an install whose breakage only
// surfaces later when an operator tries to use it.

import { formatDoctorReport, runDoctor as defaultRunDoctor } from "./doctor";
import type { DoctorReport } from "./doctor";
import { buildDoctorOptions } from "./doctor-options";

/**
 * Stable name of the env var that bypasses the gate. Exported so
 * tests, docs, and error messages reference one canonical token
 * instead of duplicating a string literal at each site.
 */
export const SKIP_GATE_ENV_VAR = "DATACORE_LOCAL_EDITION_SKIP_DOCTOR_GATE";

/**
 * The value of SKIP_GATE_ENV_VAR that triggers the bypass. Any other
 * value (including unset, empty, "0", "false") runs the gate normally.
 */
export const SKIP_GATE_VALUE = "1";

/**
 * Optional dependency overrides. Production callers use the defaults;
 * tests pass mocks to exercise the gate's branches without standing
 * up real containers, runtime, or bridge.
 */
export interface DoctorGateDeps {
  /** Defaults to process.env. */
  readonly env?: NodeJS.ProcessEnv;
  /** Defaults to ./doctor's runDoctor. Tests inject a mock. */
  readonly doctorRunner?: (options: ReturnType<typeof buildDoctorOptions>) => Promise<DoctorReport>;
  /** Defaults to process.stdout.write. Tests capture into a string. */
  readonly writeOut?: (text: string) => void;
  /** Defaults to console.warn. Tests capture into an array. */
  readonly warn?: (message: string) => void;
}

/**
 * Run the doctor gate against `bundleDir`. Throws on failure. Returns
 * void on pass or when the bypass env var is set.
 *
 * The `Error` thrown on failure has a message that:
 *   - states the number of failed checks ("Doctor gate failed: N check(s)…")
 *   - says install completed all writes but the resulting state is
 *     not consistent
 *   - tells the operator to inspect the failures above (the formatted
 *     report has already been written to stdout)
 *   - mentions the bypass env var as a last-resort recovery option
 */
export async function runDoctorGate(
  bundleDir: string,
  deps: DoctorGateDeps = {},
): Promise<void> {
  const env = deps.env ?? process.env;
  const doctorRunner = deps.doctorRunner ?? defaultRunDoctor;
  const writeOut = deps.writeOut ?? ((text) => process.stdout.write(text));
  const warn = deps.warn ?? ((m) => console.warn(m));

  if (env[SKIP_GATE_ENV_VAR] === SKIP_GATE_VALUE) {
    warn(`[install] doctor gate skipped (${SKIP_GATE_ENV_VAR}=${SKIP_GATE_VALUE})`);
    return;
  }

  const doctorOptions = buildDoctorOptions(bundleDir, env);
  const report = await doctorRunner(doctorOptions);
  const { text, exitCode } = formatDoctorReport(report);
  writeOut(text);
  writeOut("\n");

  if (exitCode !== 0) {
    throw new Error(
      `Doctor gate failed: ${report.fail} check(s) reported failures. `
      + "The install completed all of its writes, but doctor reports the resulting state is not consistent. "
      + "Inspect the failures above and remediate, or re-run with "
      + `${SKIP_GATE_ENV_VAR}=${SKIP_GATE_VALUE} to bypass (not recommended).`,
    );
  }
}
