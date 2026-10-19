import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

import { REPO_ROOT, readInternalPackageNames } from "./package-inventory.ts";

const PACKAGES = readInternalPackageNames();

describe("invariant: internal packages have contributor surfaces", () => {
  test("each package ships README.md and tsconfig.json", () => {
    const missing: string[] = [];

    for (const name of PACKAGES) {
      const packageRoot = join(REPO_ROOT, "packages", name);
      for (const rel of ["README.md", "tsconfig.json"] as const) {
        const abs = join(packageRoot, rel);
        if (!existsSync(abs)) {
          missing.push(`packages/${name}/${rel}`);
        }
      }
    }

    expect(missing).toEqual([]);
  });

  test("each package tsconfig scopes to source and package-local tests", () => {
    const violations: string[] = [];

    for (const name of PACKAGES) {
      const abs = join(REPO_ROOT, "packages", name, "tsconfig.json");
      const config = JSON.parse(readFileSync(abs, "utf8")) as {
        readonly files?: readonly string[];
        readonly include?: readonly string[];
      };
      const files = Array.isArray(config.files) ? [...config.files].sort() : [];
      const includes = Array.isArray(config.include) ? [...config.include].sort() : [];

      const usesExplicitFiles = files.length > 0 && includes.length === 0;
      const usesLegacyIncludes =
        JSON.stringify(includes) === JSON.stringify(["src/**/*.ts", "tests/**/*.ts"]);

      if (!usesExplicitFiles && !usesLegacyIncludes) {
        violations.push(`packages/${name}/tsconfig.json`);
      }
    }

    expect(violations).toEqual([]);
  });
});
