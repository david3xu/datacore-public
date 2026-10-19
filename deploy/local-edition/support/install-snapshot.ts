// Last-known-good bundle snapshot. Records the path of the bundle dir
// that just passed the post-install doctor gate, so a future failed
// install can surface a concrete rollback hint pointing operators at
// the previous known-good state.
//
// Verification-gap fix roadmap step 5c — transactional staging
// (snapshot-and-document portion). The full roadmap acceptance is:
// "kill the install at any point during execution; the previous
// deployed bundle is still fully functional and doctor against it
// still passes." With pre-flight (5b) closing the pre-docker window
// and doctor gate (5a) closing the post-docker window, the remaining
// gap is the irreducible compose-up window in between. This module
// does NOT close that window — docker compose up is intrinsically
// atomic-ish and cannot be staged into a temp dir without rewriting
// the compose model. What it DOES do: when the new install fails its
// doctor gate, the operator gets a precise path to the last-good
// bundle and the exact commands to roll back. The recovery is
// operator-initiated by design — automated rollback could itself
// fail mid-flight and we prefer the operator decide, with full
// information, over a "best-effort" automatic action that might
// leave the system worse than the failure surfaced.
//
// File location: `${DATACORE_HOME}/.last-good-bundle`. Single line,
// the *symlink-resolved* absolute path of the bundle directory that
// just passed doctor. The install is invoked through the `current`
// symlink (`./current/install-datacore-local.sh`), so naive recording
// of bundleDir would store the path of the symlink itself — which
// will point at a DIFFERENT bundle the next time install runs. We
// resolve through any symlinks at write time so the snapshot pins
// the versioned bundle directory (datacore-local-edition-X.Y.Z) and
// stays valid across symlink flips.
//
// Updated only on successful post-install doctor gate. Never deleted
// or rotated — each successful install simply overwrites with the
// new path. (A future iteration could keep a short history, but the
// "previous known-good" is the only one operators reach for in
// practice when remediation hits.)

import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * Canonical filename. Exported so tests, docs, and any future
 * tooling reference one literal instead of duplicating ".last-good-bundle"
 * at each site.
 */
export const LAST_GOOD_BUNDLE_FILENAME = ".last-good-bundle";

function snapshotPath(datacoreHome: string): string {
  return join(datacoreHome, LAST_GOOD_BUNDLE_FILENAME);
}

/**
 * Resolve any symlinks in `path`. Returns the input unchanged if
 * `realpathSync` throws (e.g. path doesn't exist on disk yet). The
 * graceful-fallback shape matches the existing `safeRealpath` helper
 * in install-datacore-local.ts; we duplicate the tiny implementation
 * here to keep the snapshot module dependency-free and self-contained
 * for testing.
 */
function safeRealpath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * Write `bundleDir` to `${datacoreHome}/.last-good-bundle`. The
 * recorded path is symlink-resolved at write time (see header
 * comment for why). Creates the parent directory if missing
 * (mkdir -p semantics). Throws on filesystem errors or empty inputs
 * so install can surface the failure via its existing try/catch.
 *
 * Called after the post-install doctor gate passes — the bundle is
 * "last-known-good" by the time we record it.
 */
export function writeLastGoodBundle(datacoreHome: string, bundleDir: string): void {
  if (!datacoreHome) throw new Error("writeLastGoodBundle: datacoreHome must be non-empty");
  if (!bundleDir) throw new Error("writeLastGoodBundle: bundleDir must be non-empty");
  const resolved = safeRealpath(bundleDir);
  const path = snapshotPath(datacoreHome);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, resolved + "\n", "utf8");
}

/**
 * Read the snapshot file and return the recorded bundle path, or
 * null if no snapshot exists yet (first install on this machine,
 * or .last-good-bundle was manually deleted). The trailing newline
 * is stripped; any other surrounding whitespace is preserved so an
 * operator who edited the file by hand sees their edit reflected
 * exactly (no silent munging).
 */
export function readLastGoodBundle(datacoreHome: string): string | null {
  if (!datacoreHome) return null;
  const path = snapshotPath(datacoreHome);
  if (!existsSync(path)) return null;
  const raw = readFileSync(path, "utf8");
  const trimmed = raw.replace(/\n+$/, "");
  return trimmed === "" ? null : trimmed;
}
