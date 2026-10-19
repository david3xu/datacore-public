/**
 * Invariant: locked-name values from `docs/architecture/DIRECTORY.md`
 * appear as bare literals in only the canonical declaration site (and
 * a small allowlist of files that legitimately need them, like the
 * config layer reading env vars). Everywhere else must import the
 * named constant.
 *
 * This is the prevention layer for the leaks that surfaced when the
 * audit tool found nine `"/api/v1/..."` literals in the HTTP
 * dispatcher. Slice 7 hardening replaced those with imports from
 * `src/platform/contracts/endpoints.ts`; this test makes sure they
 * don\u0027t come back, and catches new locked-name leaks for any
 * future locked value.
 *
 * Source: this session\u0027s locked-name leak survey + ADR 0003 (single
 * source of truth for contracts).
 *
 * Status: ENFORCED. Every protected literal has a canonical declaration
 * site listed below; appearance elsewhere fails CI.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");

interface ProtectedLiteral {
  /** Human label for the assertion message. */
  readonly name: string;
  /** Pattern that matches the bare-literal form in source code. */
  readonly pattern: RegExp;
  /** Files allowed to contain the bare literal. */
  readonly allowedFiles: readonly string[];
  /** Optional skip list for files whose mention is in a comment. */
  readonly commentLineHint?: string;
}

const PROTECTED: readonly ProtectedLiteral[] = [
  {
    name: "HTTP API prefix /api/v1",
    pattern: /["`]\/api\/v1[^"`]*["`]/,
    allowedFiles: ["src/platform/contracts/endpoints.ts"],
  },
  {
    name: "MCP endpoint /mcp",
    pattern: /["`]\/mcp["`]/,
    allowedFiles: ["src/platform/contracts/endpoints.ts"],
  },
  {
    name: "Health endpoint /health",
    pattern: /["`]\/health["`]/,
    allowedFiles: ["src/platform/contracts/endpoints.ts"],
  },
  {
    name: "Ready endpoint /ready",
    pattern: /["`]\/ready["`]/,
    allowedFiles: ["src/platform/contracts/endpoints.ts"],
  },
  {
    name: "Default HTTP/MCP port 43123",
    // Match the bare integer 43123 not preceded by a digit, so we
    // don\u0027t flag values like 1431231 (none today, but future-proof).
    pattern: /(?<![0-9])43123(?![0-9])/,
    allowedFiles: ["src/platform/config/index.ts"],
  },
];

function walk(dir: string, results: string[]): void {
  let entries: string[];
  try { entries = readdirSync(dir); } catch { return; }
  for (const entry of entries) {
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

describe("invariant: locked-name values are not hardcoded outside their canonical site", () => {
  const tsFiles: string[] = [];
  walk(join(REPO_ROOT, "src"), tsFiles);

  for (const protectedLiteral of PROTECTED) {
    test(`${protectedLiteral.name} appears only in its canonical site`, () => {
      const offenders: string[] = [];
      for (const absFile of tsFiles) {
        const rel = absFile.slice(REPO_ROOT.length + 1);
        if (protectedLiteral.allowedFiles.includes(rel)) continue;
        const source = readFileSync(absFile, "utf8");

        // Walk line-by-line so we can ignore matches inside line
        // comments. A match inside a `//` comment is descriptive,
        // not a leak.
        let lineNum = 0;
        for (const line of source.split("\n")) {
          lineNum += 1;
          const stripped = line.split("//")[0];
          if (protectedLiteral.pattern.test(stripped ?? line)) {
            offenders.push(`${rel}:${lineNum}`);
            break;
          }
        }
      }
      expect(offenders).toEqual([]);
    });
  }
});
