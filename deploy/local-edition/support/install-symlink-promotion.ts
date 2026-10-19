//
// Promote the install root's `current` symlink to point at the just-
// installed bundle directory. Without this, the installer could report
// success while `current` still pointed at the previous bundle, causing
// later operator commands to keep using stale support files.
//
// Atomicity: POSIX `symlink(target, path)` fails if `path` already
// exists, so we cannot just overwrite. The standard atomic-replace
// pattern is symlink(target, path.tmp) + rename(path.tmp, path).
// rename(2) is atomic for path entries within the same directory on
// the same filesystem, so the operator-visible `current` either
// points at the old target or the new target — never neither.
//
// Safety: if `current` exists but is NOT a symlink (real directory,
// real file), we refuse to delete it. That state should never arise
// from running install, but guarding against it means a misnamed
// scratch directory the operator might have created cannot be wiped
// out by a future install.

import { existsSync, lstatSync, readlinkSync, renameSync, symlinkSync, unlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { randomBytes } from "node:crypto";

export interface PromoteCurrentSymlinkResult {
  /** True when the symlink target changed (or was created). False when no-op. */
  readonly promoted: boolean;
  /** The previous symlink target, or null if no symlink existed beforehand. */
  readonly previousTarget: string | null;
  /** The current target after this call (relative basename of bundleDir). */
  readonly currentTarget: string;
}

/**
 * Promote the `current` symlink in bundleDir's parent directory to
 * point at the bundleDir's basename.
 *
 * The symlink target is the bundleDir's basename rather than its
 * absolute path so the install root remains relocatable: an operator
 * who moves /Users/alice/Applications/datacore-local/ to a backup
 * disk and then symlinks it back to a new location doesn't end up
 * with `current -> /Users/alice/Applications/datacore-local/datacore-local-edition-X.Y.Z`
 * pointing at the old absolute path.
 *
 * Idempotent: if `current` already points at the correct target,
 * does nothing and returns promoted=false.
 *
 * Throws if `current` exists as a non-symlink (a real directory or
 * real file). This indicates operator-side state we won't silently
 * overwrite.
 */
export function promoteCurrentSymlink(bundleDir: string): PromoteCurrentSymlinkResult {
  const parent = dirname(bundleDir);
  const target = basename(bundleDir);
  const currentPath = join(parent, "current");

  let previousTarget: string | null = null;
  if (existsSync(currentPath) || lstatSafeExists(currentPath)) {
    const stat = lstatSync(currentPath);
    if (!stat.isSymbolicLink()) {
      throw new Error(
        `Refusing to overwrite ${currentPath}: it exists but is not a symlink (likely operator-created state). ` +
          "Move or remove it manually, then re-run install.",
      );
    }
    previousTarget = readlinkSync(currentPath);
    if (previousTarget === target) {
      return { promoted: false, previousTarget, currentTarget: target };
    }
  }

  // Atomic-replace via symlink(tmp) + rename(tmp, current). The tmp
  // name uses a crypto-random suffix so concurrent installs (which
  // should not happen but might if an operator triggers two installs
  // in parallel) don't collide on the tmp path.
  const tmpName = `current.swap.${randomBytes(8).toString("hex")}`;
  const tmpPath = join(parent, tmpName);
  symlinkSync(target, tmpPath);
  try {
    renameSync(tmpPath, currentPath);
  } catch (error) {
    // rename failed — clean up the dangling tmp symlink so we don't
    // leave install-root litter behind.
    try {
      unlinkSync(tmpPath);
    } catch {
      // best-effort cleanup; surface the original error
    }
    throw error;
  }

  return { promoted: true, previousTarget, currentTarget: target };
}

/**
 * lstat-existence check that distinguishes a broken/dangling symlink
 * (lstat succeeds, stat fails) from a truly missing path. existsSync
 * returns false for a dangling symlink, which would cause us to skip
 * the "previous target" capture and try to recreate the symlink
 * unconditionally — the rename pattern handles that, but reading the
 * previous target gives a more useful return value to the caller.
 */
function lstatSafeExists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}
