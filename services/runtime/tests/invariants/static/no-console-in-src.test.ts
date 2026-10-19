/**
 * Invariant: runtime code under `src/` never calls `console.*`.
 * Operational logs go through `src/platform/logging/`, which emits
 * structured JSON to stderr. `console.log`/`console.error`/etc. is
 * unstructured and breaks every downstream log consumer.
 *
 * CLI scripts under `scripts/` are exempt — they print to operator
 * terminals, not service logs, and `console.log` is the right
 * choice there.
 *
 * Source: this session's structured-logging pass (Path C1).
 *
 * Status: ENFORCED. A `console.*` call landing under `src/` makes
 * CI fail.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
const SRC_ROOT = join(REPO_ROOT, "src");

function listTs(dir: string, results: string[]): void {
  let entries: string[];
  try { entries = readdirSync(dir); } catch { return; }
  for (const e of entries) {
    const abs = join(dir, e);
    let stat;
    try { stat = statSync(abs); } catch { continue; }
    if (stat.isDirectory()) listTs(abs, results);
    else if (e.endsWith(".ts")) results.push(abs);
  }
}

describe("invariant: no console.* in src/", () => {
  const tsFiles: string[] = [];
  listTs(SRC_ROOT, tsFiles);

  test("every src/ file routes operational output through platform/logging", () => {
    const offenders: string[] = [];
    const consoleCall = /\bconsole\.(log|info|warn|error|debug|trace)\s*\(/;

    for (const file of tsFiles) {
      const source = readFileSync(file, "utf8");
      let lineNum = 0;
      for (const line of source.split("\n")) {
        lineNum += 1;
        // Strip line comments before testing — a comment that
        // mentions `console.log` is descriptive, not a leak.
        const stripped = line.split("//")[0] ?? line;
        if (consoleCall.test(stripped)) {
          offenders.push(`${file.slice(REPO_ROOT.length + 1)}:${lineNum}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });
});
