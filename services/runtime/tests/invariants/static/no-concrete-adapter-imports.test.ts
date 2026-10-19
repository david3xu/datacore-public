import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
const FORBIDDEN_PATTERNS = [
  /from ["'][^"']*adapters\/search\/postgres\/index\.js["']/,
  /from ["'][^"']*adapters\/storage\/postgres\/index\.js["']/,
  /from ["']pg["']/,
];

function walk(dir: string, results: string[]): void {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }

  for (const entry of entries) {
    const abs = join(dir, entry);
    let stats;
    try {
      stats = statSync(abs);
    } catch {
      continue;
    }

    if (stats.isDirectory()) {
      walk(abs, results);
      continue;
    }

    if (entry.endsWith(".ts")) {
      results.push(abs);
    }
  }
}

describe("invariant: runtime layers avoid concrete backend imports outside src/adapters/", () => {
  const tsFiles: string[] = [];
  walk(join(REPO_ROOT, "src"), tsFiles);

  test("only src/adapters/ may import concrete backend modules or pg", () => {
    const offenders: string[] = [];

    for (const absFile of tsFiles) {
      const rel = absFile.slice(REPO_ROOT.length + 1);
      if (rel.startsWith("src/adapters/")) {
        continue;
      }

      const source = readFileSync(absFile, "utf8");
      let lineNumber = 0;
      for (const line of source.split("\n")) {
        lineNumber += 1;
        const stripped = line.split("//")[0] ?? line;
        if (FORBIDDEN_PATTERNS.some((pattern) => pattern.test(stripped))) {
          offenders.push(`${rel}:${lineNumber}`);
          break;
        }
      }
    }

    expect(offenders).toEqual([]);
  });
});
