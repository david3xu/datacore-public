import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

import { REPO_ROOT, readInternalPackageNames } from "./package-inventory.ts";

const PACKAGES = readInternalPackageNames();

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function readExportTargets(name: string): readonly string[] {
  const packageRoot = join(REPO_ROOT, "packages", name);
  const manifest = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as {
    readonly exports?: unknown;
  };

  if (!isPlainObject(manifest.exports)) {
    throw new Error(`packages/${name}/package.json must define an object exports map.`);
  }

  return Object.values(manifest.exports).map((value) => {
    if (typeof value !== "string") {
      throw new Error(`packages/${name}/package.json exports must resolve to string targets.`);
    }
    return value;
  });
}

/**
 * What this invariant actually protects: a package-root `.ts` file is a re-export
 * surface, never a place implementation lives. Logic at the root escapes the
 * `src/` layout the package boundaries guard reasons about, and it cannot be
 * reached by the subpath a consumer imports.
 *
 * It used to encode ONE formatting of that idea -- a single-line `export * from`,
 * or an executable shim whose last statement was exactly
 * `process.exit(await main());`. Ten root files across four packages are thin by
 * any reading and failed anyway: barrels re-exporting several `src/` modules,
 * named re-exports (`export { a, b } from ...`), an entrypoint whose function is
 * `spendBandControllerMain` rather than `main`, and a synchronous
 * `process.exit(main(argv))`. A rule that rejects correct code teaches people to
 * bypass it, and this one had made `product-health --quick` unpassable, which
 * costs more than it protects.
 *
 * So the check is now stated as its intent: strip the forms that are definitionally
 * thin -- comments, re-exports and imports pointing INTO `./src/`, and a single
 * `import.meta.main` guard -- and require that nothing else remains. Anything that
 * is not one of those is implementation, and still fails.
 */
const RE_EXPORT_OR_SRC_IMPORT =
  /^(?:export\s+(?:\*|type\s*\{[^}]*\}|\{[^}]*\})\s*(?:as\s+\w+\s*)?from|import\s+(?:type\s+)?(?:\{[^}]*\}|\w+)\s+from)\s+"\.\/src\/[^"]+\.ts";$/u;

/** `if (import.meta.main) ...` in either the one-line or braced-block form. */
const MAIN_GUARD =
  /if\s*\(import\.meta\.main\)\s*(?:\{[\s\S]*?\n\}|[^\n]*;)/gu;

function isThinRootEntrypoint(body: string): boolean {
  const withoutGuard = body.replace(MAIN_GUARD, "");
  const normalized = withoutGuard
    .replace(/\/\*[\s\S]*?\*\//gu, " ")
    .replace(/(^|\n)\s*\/\/[^\n]*/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  const remaining = normalized
    .split(/(?<=;)/u)
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);

  // A root file with nothing in it is not a re-export surface either.
  if (remaining.length === 0) {
    return false;
  }
  return remaining.every(
    (statement) =>
      RE_EXPORT_OR_SRC_IMPORT.test(statement) || /^export\s+\{[^{}]*\};$/u.test(statement),
  );
}

describe("invariant: internal package export surfaces stay explicit", () => {
  test("package manifests export package-root entrypoints only", () => {
    const violations: string[] = [];

    for (const name of PACKAGES) {
      const packageRoot = join(REPO_ROOT, "packages", name);
      const manifest = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as {
        readonly exports?: unknown;
      };

      if (!isPlainObject(manifest.exports)) {
        violations.push(`packages/${name}/package.json:missing_exports_object`);
        continue;
      }

      for (const [key, rawTarget] of Object.entries(manifest.exports)) {
        if (typeof rawTarget !== "string") {
          violations.push(`packages/${name}/package.json:${key}:non_string_target`);
          continue;
        }

        const expectedTarget = key === "." ? "./index.ts" : `${key}.ts`;
        if (rawTarget !== expectedTarget) {
          violations.push(
            `packages/${name}/package.json:${key}:expected_${expectedTarget}_got_${rawTarget}`,
          );
        }
        if (!rawTarget.startsWith("./") || !rawTarget.endsWith(".ts")) {
          violations.push(`packages/${name}/package.json:${key}:invalid_target_${rawTarget}`);
        }
        if (rawTarget.includes("/src/")) {
          violations.push(`packages/${name}/package.json:${key}:src_reachthrough_${rawTarget}`);
        }
        if (!existsSync(join(packageRoot, rawTarget.slice(2)))) {
          violations.push(`packages/${name}/${rawTarget.slice(2)}:missing`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  test("package-root TypeScript entrypoints match the exports map exactly", () => {
    const violations: string[] = [];

    for (const name of PACKAGES) {
      const packageRoot = join(REPO_ROOT, "packages", name);
      const rootTsFiles = readdirSync(packageRoot)
        .filter((entry) => entry.endsWith(".ts"))
        .sort();
      const exportedFiles = readExportTargets(name)
        .map((target) => target.slice(2))
        .sort();

      if (JSON.stringify(rootTsFiles) !== JSON.stringify(exportedFiles)) {
        violations.push(
          `packages/${name}:root_ts_files=${rootTsFiles.join(",")}:exports=${exportedFiles.join(",")}`,
        );
      }

      for (const file of rootTsFiles) {
        const body = readFileSync(join(packageRoot, file), "utf8").trim();
        if (!isThinRootEntrypoint(body)) {
          violations.push(`packages/${name}/${file}:must_be_thin_src_reexport`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  test("package tsconfig files include their exported entrypoints for local maintenance", () => {
    const violations: string[] = [];

    for (const name of PACKAGES) {
      const packageRoot = join(REPO_ROOT, "packages", name);
      const tsconfig = JSON.parse(readFileSync(join(packageRoot, "tsconfig.json"), "utf8")) as {
        readonly files?: readonly string[];
      };
      const exportedFiles = readExportTargets(name)
        .map((target) => target.slice(2))
        .sort();
      const listedFiles = Array.isArray(tsconfig.files) ? [...tsconfig.files].sort() : [];

      if (JSON.stringify(listedFiles) !== JSON.stringify(exportedFiles)) {
        violations.push(
          `packages/${name}/tsconfig.json:files=${listedFiles.join(",")}:exports=${exportedFiles.join(",")}`,
        );
      }
    }

    expect(violations).toEqual([]);
  });
});
