/**
 * Invariant: the default Runtime verification lane stays self-contained,
 * while DB-backed suites remain explicit and CI-enforced.
 *
 * Source: `plan.md` task `DCR-VS1`, `CLAUDE.md`, and `AGENTS.md`.
 *
 * Status: ENFORCED. The default local proof surface must not silently
 * depend on `DATACORE_TEST_DATABASE_URL`.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

const RUNTIME_ROOT = join(import.meta.dir, "..", "..", "..");
const MONOREPO_ROOT = join(RUNTIME_ROOT, "..", "..");

interface PackageManifest {
  readonly scripts?: Record<string, string>;
}

function readPackageManifest(): PackageManifest {
  return JSON.parse(readFileSync(join(RUNTIME_ROOT, "package.json"), "utf8")) as PackageManifest;
}

describe("invariant: Runtime check lanes stay honest", () => {
  test("package scripts split self-contained and DB-backed coverage explicitly", () => {
    const pkg = readPackageManifest();
    const scripts = pkg.scripts ?? {};

    expect(scripts.test).toBeDefined();
    expect(scripts["test:db"]).toBeDefined();
    expect(scripts.check).toBeDefined();
    expect(scripts["check:db"]).toBeDefined();

    expect(scripts.test).not.toContain("tests/e2e");
    expect(scripts.test).not.toContain("tests/invariants/runtime");
    expect(scripts.test).not.toContain("legacy-import.integration.test.ts");
    expect(scripts.test).not.toContain("legacy-bridge.integration.test.ts");
    expect(scripts.test).not.toContain("operator-cli.integration.test.ts");

    expect(scripts["test:db"]).toContain("tests/e2e");
    expect(scripts["test:db"]).toContain("tests/invariants/runtime");
    expect(scripts["test:db"]).toContain("legacy-import.integration.test.ts");
    expect(scripts["test:db"]).toContain("legacy-bridge.integration.test.ts");
    expect(scripts["test:db"]).toContain("operator-cli.integration.test.ts");

    expect(scripts.check).toBe("bun run typecheck && bun run audit drift && bun run test");
    expect(scripts["check:db"]).toBe("bun run check && bun run test:db");
  });

  test("root runtime CI runs both self-contained and DB-backed lanes", () => {
    const workflow = readFileSync(
      join(MONOREPO_ROOT, ".github", "workflows", "runtime-check.yml"),
      "utf8",
    );

    expect(workflow).toContain("DATACORE_TEST_DATABASE_URL:");
    expect(workflow).toContain("name: Run self-contained check lane");
    expect(workflow).toContain("run: bun run check");
    expect(workflow).toContain("name: Run DB-backed test lane");
    expect(workflow).toContain("run: bun run test:db");
  });
});
