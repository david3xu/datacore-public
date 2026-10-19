/**
 * Invariant: numeric bounds and runtime defaults that are shared across
 * features live exactly once, in `src/platform/contracts/bounds.ts`.
 * Re-declaring `DEFAULT_LIMIT = 20` in three feature services is exactly
 * the kind of drift this invariant prevents — it is the bounds analogue
 * of `enum-source-unique` for the event-type vocabulary.
 *
 * Source: this session\u0027s extraction of `LIMIT_DEFAULT`, `LIMIT_MAX`,
 * `WARM_START_LIMIT_*`, and `WARM_START_BUDGET_TOKENS_*` into the
 * shared bounds module. Companion to ADR 0003 (single source of truth
 * for contracts).
 *
 * Status: ENFORCED. Adding a re-declaration in any feature service or
 * platform module fails CI.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");

// The set of bound names that must originate from bounds.ts. Adding a
// new shared bound means adding it here; that is the explicit step
// that pins the convention.
const PROTECTED_NAMES = [
  "LIMIT_DEFAULT",
  "LIMIT_MAX",
  "WARM_START_LIMIT_DEFAULT",
  "WARM_START_LIMIT_MAX",
  "WARM_START_BUDGET_TOKENS_MAX",
];

const CANONICAL_FILE = "src/platform/contracts/bounds.ts";

function walk(dir: string, results: string[]): void {
  for (const entry of readdirSync(dir)) {
    const abs = join(dir, entry);
    let stat;
    try { stat = statSync(abs); } catch { continue; }
    if (stat.isDirectory()) {
      walk(abs, results);
    } else if (entry.endsWith(".ts")) {
      results.push(abs);
    }
  }
}

describe("invariant: shared bounds have a single declaration site", () => {
  const tsFiles: string[] = [];
  walk(join(REPO_ROOT, "src"), tsFiles);

  for (const name of PROTECTED_NAMES) {
    test(`${name} is declared in ${CANONICAL_FILE} only`, () => {
      const declarationPattern = new RegExp(
        `^\\s*export const ${name}\\b|^\\s*const ${name}\\s*=`,
        "m",
      );
      const declaringFiles: string[] = [];
      for (const file of tsFiles) {
        const source = readFileSync(file, "utf8");
        if (declarationPattern.test(source)) {
          declaringFiles.push(file.slice(REPO_ROOT.length + 1));
        }
      }
      expect(declaringFiles).toEqual([CANONICAL_FILE]);
    });
  }
});
