import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { findExecutableLocalPaths } from "../../src/product-health/guards/local-paths.ts";
import { findTrackedGeneratedState } from "../../src/product-health/guards/generated-state.ts";

/**
 * findTrackedGeneratedState skips paths that do not exist on disk, so a list of
 * invented paths passes no matter what the rules do. These build a real tree so
 * the rules actually run.
 */
function fixture(files: readonly string[]): string[] {
  const root = mkdtempSync(join(tmpdir(), "generated-state-"));
  return files.map((rel) => {
    const abs = join(root, rel);
    mkdirSync(join(abs, ".."), { recursive: true });
    writeFileSync(abs, "x", "utf8");
    return abs;
  });
}

describe("product-health guards", () => {
  test("blocks generated state by exact name, runtime-data, and fragment", () => {
    const [env, runtimeData, transcript, safe] = fixture([
      "deploy/compose/.env",
      "runtime-data/events.jsonl",
      "notes/raw-transcript-2026.md",
      "docs/product/safe.md",
    ]);
    const blocked = findTrackedGeneratedState([env, runtimeData, transcript, safe]);
    expect(blocked).toContain(env);
    expect(blocked).toContain(runtimeData);
    expect(blocked).toContain(transcript);
    expect(blocked).not.toContain(safe);
  });

  test("waives only the fuzzy fragment match under docs/phd-research", () => {
    // "06-transcripts-checklist.md" is a hand-written checklist that merely names
    // transcripts. It blocked product-health until the fragment match was waived.
    const [checklist, researchEnv] = fixture([
      "docs/phd-research/30-application/06-transcripts-checklist.md",
      "docs/phd-research/30-application/.env",
    ]);
    const blocked = findTrackedGeneratedState([checklist, researchEnv]);
    expect(blocked).not.toContain(checklist);
    // The hard checks still apply inside the exempt tree.
    expect(blocked).toContain(researchEnv);
  });

  test("scopes the exemption to docs/phd-research and nothing adjacent", () => {
    const [research, product, sibling] = fixture([
      "docs/phd-research/raw-transcript-notes.md",
      "docs/product/raw-transcript-notes.md",
      "phd-research/raw-transcript-notes.md",
    ]);
    const blocked = findTrackedGeneratedState([research, product, sibling]);
    expect(blocked).not.toContain(research);
    expect(blocked).toContain(product);
    expect(blocked).toContain(sibling);
  });

  test("keeps executable local path scanner callable", () => {
    expect(Array.isArray(findExecutableLocalPaths("/definitely/not/current/home"))).toBe(true);
  });
});
