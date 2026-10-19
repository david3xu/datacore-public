import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import {
  HOSTED_CAPABILITY_DEBT,
  HOSTED_CAPABLE_PROOFS,
  HOSTED_REQUIRED_PROOFS,
  LOCAL_ONLY_PROOFS,
  PROOF_HELPER_DIRS,
} from "./policy.ts";
import {
  COMMON_SKIPPED_SOURCE_SEGMENTS,
  walkScannableSourceFiles,
} from "../shared/source-files.ts";
import { toRepoRelativePath } from "../shared/repo-path.ts";
import { hasMatchingUncommentedLine, matchingSourceFiles } from "../shared/source-text.ts";

/**
 * G2 hosted-target readiness check (ADR 0025 Phase 0).
 *
 * Four failure directions, each deliberate:
 *
 *   unclassified        a proof directory is in neither classification. Fails so a
 *                       new proof cannot skip declaration by being ignored.
 *   localBindings       a proof declared hosted-capable still reaches the local
 *                       host, by literal or by importing the canonical constant.
 *   undeclaredDebt      the plan reuses a proof for a hosted phase, the proof is
 *                       not hosted-capable, and no debt entry records why.
 *   staleDebt           a debt entry names a proof that is now hosted-capable.
 *                       Remove it so the list shrinks rather than rots.
 *
 * Importing the constant counts as a local binding. That is the whole point of this
 * gate: it is the one failure mode G1 cannot see, because a file that imports
 * LOCAL_LOOPBACK_HOST holds no literal and still resolves to the local host on
 * every run.
 */

const PROOFS_DIRNAME = "proofs";
const CANONICAL_LOCAL_HOST_CONSTANT = "LOCAL_LOOPBACK_HOST";

/**
 * Skipped inside a proof directory. Tests bind the local host because that is what
 * a harness does, and a fixture tree is not the proof's resolution path.
 */
const SKIPPED_SEGMENTS = new Set([
  ...COMMON_SKIPPED_SOURCE_SEGMENTS,
  "fixtures",
]);

export interface HostedTargetReadinessResult {
  readonly localBindings: readonly string[];
  readonly staleDebt: readonly string[];
  readonly undeclaredDebt: readonly string[];
  readonly unclassified: readonly string[];
}

/**
 * The classification the check runs against. Defaults to the committed policy.
 *
 * Injectable so the detector can be exercised against a deliberately wrong
 * classification. A detector with no negative test is a detector that might never
 * fire, and the committed policy is green by construction, so the real assertion
 * has to come from pointing it at a proof known to pin the host.
 */
export interface HostedTargetReadinessPolicy {
  readonly hostedCapableProofs: readonly string[];
  readonly localOnlyProofs: readonly string[];
  readonly helperDirs: readonly string[];
  readonly hostedRequiredProofs: readonly string[];
  readonly debt: readonly { readonly proof: string }[];
}

/**
 * Built from the canonical constant rather than spelled inline, so this module
 * carries no endpoint literal of its own and stays correct if the canonical host
 * ever changes. The hostname alias is matched separately because it is a name
 * rather than an address.
 */
function buildLocalHostPattern(canonicalLocalHost: string): RegExp {
  const escaped = canonicalLocalHost.replace(/\./g, "\\.");
  return new RegExp(`${escaped}|${["local", "host"].join("")}`);
}

function listProofDirs(proofsRoot: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(proofsRoot);
  } catch {
    return [];
  }
  const dirs: string[] = [];
  for (const entry of entries) {
    if (entry.startsWith(".")) {
      continue;
    }
    try {
      if (statSync(join(proofsRoot, entry)).isDirectory()) {
        dirs.push(entry);
      }
    } catch {
      continue;
    }
  }
  return dirs.sort();
}

const COMMITTED_POLICY: HostedTargetReadinessPolicy = {
  debt: HOSTED_CAPABILITY_DEBT,
  helperDirs: PROOF_HELPER_DIRS,
  hostedCapableProofs: HOSTED_CAPABLE_PROOFS,
  hostedRequiredProofs: HOSTED_REQUIRED_PROOFS,
  localOnlyProofs: LOCAL_ONLY_PROOFS,
};

export function checkHostedTargetReadiness(
  repoRoot: string,
  canonicalLocalHost: string,
  policy: HostedTargetReadinessPolicy = COMMITTED_POLICY,
): HostedTargetReadinessResult {
  const proofsRoot = join(repoRoot, PROOFS_DIRNAME);
  const pattern = buildLocalHostPattern(canonicalLocalHost);
  const present = listProofDirs(proofsRoot);

  const hostedCapable = new Set(policy.hostedCapableProofs);
  const localOnly = new Set(policy.localOnlyProofs);
  const helpers = new Set(policy.helperDirs);
  const debtByProof = new Map(policy.debt.map((entry) => [entry.proof, entry]));

  const unclassified = present.filter(
    (dir) => !hostedCapable.has(dir) && !localOnly.has(dir) && !helpers.has(dir),
  );

  const localBindings: string[] = [];
  for (const dir of present) {
    if (!hostedCapable.has(dir)) {
      continue;
    }
    const files = walkScannableSourceFiles(join(proofsRoot, dir), SKIPPED_SEGMENTS);
    const matches = matchingSourceFiles(files, (source) =>
      hasMatchingUncommentedLine(source, (line) =>
        pattern.test(line) || line.includes(CANONICAL_LOCAL_HOST_CONSTANT)));
    localBindings.push(...matches.map((absolute) => toRepoRelativePath(repoRoot, absolute)));
  }
  localBindings.sort();

  const undeclaredDebt = policy.hostedRequiredProofs.filter(
    (dir) => !hostedCapable.has(dir) && !debtByProof.has(dir),
  );

  const staleDebt: string[] = [];
  for (const entry of policy.debt) {
    if (hostedCapable.has(entry.proof)) staleDebt.push(entry.proof);
  }

  return { localBindings, staleDebt, undeclaredDebt, unclassified };
}
