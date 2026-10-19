import {
  COMMON_SKIPPED_SOURCE_SEGMENTS,
  walkScannableSourceFiles,
} from "../shared/source-files.ts";
import { toRepoRelativePath } from "../shared/repo-path.ts";
import { hasMatchingUncommentedLine, matchingSourceFiles } from "../shared/source-text.ts";
import {
  LOOPBACK_EXEMPT_FILES,
  LOOPBACK_LITERAL_BASELINE,
} from "./baseline.ts";

/**
 * G1 endpoint-literal ratchet (ADR 0025 Phase 0).
 *
 * Scans non-test source for loopback host literals and compares against a
 * committed baseline. Two failure directions, both deliberate:
 *
 *   newLeaks    a file outside the baseline contains a literal. Import
 *               LOCAL_LOOPBACK_HOST instead.
 *   staleEntries a baseline file no longer contains one. Remove the entry so the
 *               baseline shrinks as work lands rather than rotting.
 *
 * Comment-only mentions do not count. A literal inside a `//` or `#` comment is
 * documentation, and flagging it would push people to delete explanations.
 */

/**
 * Directories skipped entirely. Tests are excluded by rule: binding loopback is
 * what a test harness does, and listing ~80 test files as baseline entries would
 * bury the ones that matter.
 */
const SKIPPED_SEGMENTS = new Set([
  ...COMMON_SKIPPED_SOURCE_SEGMENTS,
  "tests",
  "proofs",
  "smoke-tests",
]);

const LOOPBACK_PATTERN = /127\.0\.0\.1|localhost/;

export interface EndpointLiteralRatchetResult {
  readonly newLeaks: readonly string[];
  readonly observed: readonly string[];
  readonly staleEntries: readonly string[];
}

export function checkEndpointLiterals(
  repoRoot: string,
): EndpointLiteralRatchetResult {
  const files = walkScannableSourceFiles(repoRoot, SKIPPED_SEGMENTS);
  const candidates = files.filter((absolute) =>
    !LOOPBACK_EXEMPT_FILES.includes(toRepoRelativePath(repoRoot, absolute)));
  const observed = matchingSourceFiles(
    candidates,
    (source) => hasMatchingUncommentedLine(source, (line) => LOOPBACK_PATTERN.test(line)),
  ).map((absolute) => toRepoRelativePath(repoRoot, absolute)).sort();

  const baseline = new Set(LOOPBACK_LITERAL_BASELINE);
  const observedSet = new Set(observed);

  return {
    newLeaks: observed.filter((rel) => !baseline.has(rel)),
    observed,
    staleEntries: LOOPBACK_LITERAL_BASELINE.filter(
      (rel) => !observedSet.has(rel),
    ),
  };
}
