/**
 * G2 hosted-target readiness policy (ADR 0025 Phase 0).
 *
 * ## Why this gate is not expressible in terms of G1
 *
 * The G2 specification originally said this gate passes when G1's baseline covers
 * the proof's own module. It cannot. G1's scanner skips the proofs segment
 * wholesale, so no proof module can ever appear in its baseline.
 *
 * The deeper problem is that G1 and G2 assert different properties. G1 removes
 * endpoint literals. It does not create configurability, and the remedy G1
 * recommends actively produces hosted-unpointable code: a file that imports
 * LOCAL_LOOPBACK_HOST satisfies G1 perfectly while resolving to the local host
 * unconditionally. proofs/full-platform/proof.ts is the worked example. It reads
 * all three ports from the environment and then fixes the host to the imported
 * constant, so every port override still only ever reaches the local machine.
 *
 * So G2 classifies proofs by whether their target resolution can honestly address
 * a hosted target, and G1 remains a useful but insufficient precondition.
 */

/** Directories under proofs/ that hold shared helpers rather than a proof. */
export const PROOF_HELPER_DIRS: readonly string[] = ["shared"];

/**
 * Proofs whose target resolution comes from configuration with hard failure when
 * absent, and which carry no loopback dependency in their non-test files.
 *
 * Asserted rather than assumed: adding a directory here makes the gate require
 * zero loopback references inside it.
 */
export const HOSTED_CAPABLE_PROOFS: readonly string[] = [
  "append-latency",
  "auto-workflow",
  "dispatch-preflight",
  "full-platform",
  "live-database-read-surface",
];

/**
 * Proofs where the local host is correct by design. Pointing them at a hosted
 * target is meaningless, so loopback is permitted and the classification exists to
 * make that explicit rather than to exempt them by silence.
 */
export const LOCAL_ONLY_PROOFS: readonly string[] = [
  "basic-local-entry",
  // compatibility tests a candidate runtime image against the local
  // docker-compose topology (proofs/full-platform/run.sh --target local,
  // hardcoded). Deliberate scoping, not a gap: there is no hosted variant
  // of "does this image work in the stack." See HOSTED_REQUIRED_PROOFS'
  // history for the debt entry this replaced.
  "compatibility",
  // front-door supports --target local|hosted (C3, docker-exec credential
  // minting replaced by POST /api/v1/agents), but its own run.sh still
  // carries an unconditional LOCAL_LOOPBACK_HOST literal (line 3) that
  // would fail this gate's scan even though it's local-mode-only in
  // practice. Not moved to HOSTED_CAPABLE_PROOFS: fixing the scan would
  // mean shelling out to fetch the constant just to dodge a text match,
  // which is exactly the letter-not-spirit workaround this gate exists to
  // catch, not a fix worth making. Left local-only until either the
  // literal is genuinely restructured out or the gate itself learns to
  // reason about guarded branches instead of raw text.
  "front-door",
  "human-ai-team-flow",
  "local-edition",
  "memory-compression",
  "planning-ledger-lifecycle",
];

/**
 * Proofs the deployment plan reuses as a gate for a hosted phase. Each one must be
 * hosted-capable or carry an explicit debt entry below.
 */
export const HOSTED_REQUIRED_PROOFS: readonly string[] = [
  "append-latency",
  "auto-workflow",
  "dispatch-preflight",
  "front-door",
  "full-platform",
  "human-ai-team-flow",
  "live-database-read-surface",
];

export interface HostedCapabilityDebtEntry {
  readonly proof: string;
  readonly blockingSite: string;
  readonly reason: string;
}

/**
 * The real migration debt: proofs the plan reuses for a hosted phase that cannot
 * yet address one. Recorded rather than asserted away, so the gate lands green and
 * the list shrinks as the work is done.
 *
 * A stale entry fails, exactly as in G1. When a proof becomes hosted-capable its
 * entry must be removed, which is what makes this ratchet rather than rot.
 *
 * blockingSite names the specific place that fixes the proof, so each entry is a
 * work item rather than a complaint.
 */
export const HOSTED_CAPABILITY_DEBT: readonly HostedCapabilityDebtEntry[] = [
  {
    proof: "front-door",
    blockingSite: "proofs/front-door/run.sh (17 mcp_tool_call sites; see packages/script-boundary-guards/src/front-door-tool-parity)",
    reason:
      "Not blocked by target resolution -- --target local|hosted both derive their target from configuration (C3 remote identity minting replaced the docker-exec-only credential mint for the hosted branch). The real blocker is that the call sequence is not executable by a front-door identity at all, in either target. Runtime gates tools/call by MCP tool bundle; the identity run.sh mints is matched to the front_door bundle, which has never granted start_task, update_task, or record_review_verdict (introduced by commit 82f1859, 2026-05-26). run.sh calls those three directly at 17 sites. The front-door role's actual interface is the composed lifecycle tools (start_lifecycle_work, shape_task_for_execution, prepare_execution_transition, prepare_review_flow, resume_rework_flow, prepare_close_transition); run.sh predates that surface and was never migrated. G6 (packages/script-boundary-guards/src/front-door-tool-parity) ratchets the 17 sites down as they migrate; run.sh:3's loopback literal is real but secondary -- fixing it would not make this proof runnable.",
  },
  {
    proof: "human-ai-team-flow",
    blockingSite: "proofs/front-door/run.sh (see the front-door entry above)",
    reason:
      "Its own validation is target-agnostic -- it only reads whatever front-door summary.json it's pointed at via --skip-front-door-proof / DATACORE_FRONT_DOOR_PROOF_ARTIFACT_DIR, and its own files carry no local literal. But there is currently no summary to feed it: front-door's call sequence fails before completion in both --target local and --target hosted (see the front-door entry above), so no local or hosted run -- past or present -- has produced one. This cannot be closed by running front-door hosted until front-door itself is runnable.",
  },
];
