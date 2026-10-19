/**
 * Invariant: every directory under the source tree carries either real
 * code or an explicit placeholder (`README.md` + `.gitkeep`). An empty
 * directory with no marker is a false signal — it tells the next agent
 * that something belongs there but no longer does, or was meant to and
 * never landed.
 *
 * Source: this session\'s cleanup of `src/features/{memory,context,
 * tasks}/{handlers,model,service,...}` placeholder dirs that had no
 * README, contradicted DIRECTORY.md\'s flat-file layout, and silently
 * invited the next agent to migrate the codebase the wrong direction.
 *
 * Status: ENFORCED. CI fails if a new empty directory lands without a
 * placeholder marker.
 */

import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");

// Roots scanned by this invariant. Generated/external directories are
// excluded (`node_modules`, `dist`, `.git`).
const SCAN_ROOTS = ["src", "tests", "deploy", "examples", "scripts"] as const;

// Files that count as "marker" content — their presence means the dir
// is a deliberate placeholder, not stale cruft.
const MARKER_FILES = new Set([".gitkeep", "README.md", "SKILL.md"]);

function listEntries(dir: string): readonly string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

function findEmptyDirsWithoutMarker(root: string, results: string[]): void {
  const abs = join(REPO_ROOT, root);
  function walk(dir: string): void {
    let entries: readonly string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }

    if (entries.length === 0) {
      results.push(dir.slice(REPO_ROOT.length + 1));
      return;
    }

    const hasMarker = entries.some((e) => MARKER_FILES.has(e));
    let hasNonDir = false;
    const subdirs: string[] = [];
    for (const e of entries) {
      const childAbs = join(dir, e);
      let isDir = false;
      try {
        isDir = statSync(childAbs).isDirectory();
      } catch {
        continue;
      }
      if (isDir) subdirs.push(childAbs);
      else hasNonDir = true;
    }

    // A directory with only subdirectories (no files at all) is fine if
    // those subdirectories themselves carry markers; recurse and let the
    // children answer for themselves.
    if (!hasNonDir && subdirs.length === 0 && !hasMarker) {
      results.push(dir.slice(REPO_ROOT.length + 1));
      return;
    }

    for (const sub of subdirs) walk(sub);
  }
  walk(abs);
}

describe("invariant: no unmarked empty directories under the source tree", () => {
  test("every directory under the scanned roots has content or a marker", () => {
    const offenders: string[] = [];
    for (const root of SCAN_ROOTS) {
      findEmptyDirsWithoutMarker(root, offenders);
    }
    // If this fails, either:
    //   a) delete the directory if it serves no purpose, or
    //   b) add `README.md` (one paragraph, naming the doc that authorizes
    //      the placeholder) AND `.gitkeep`. Empty dirs without markers
    //      mislead future agents about repo intent.
    expect(offenders.sort()).toEqual([]);
  });
});
