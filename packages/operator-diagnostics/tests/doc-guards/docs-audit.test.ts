import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  auditDocumentation,
  extractIndexedPaths,
  isActiveDoc,
  isAllowlistedFromIndex,
  isArchivedDoc,
  isResearchDoc,
} from "../../src/doc-guards/docs-audit.ts";

describe("docs audit", () => {
  test("treats archive and immutable audit paths as inactive", () => {
    expect(isArchivedDoc("docs/archive/product/foo.md")).toBe(true);
    expect(isAllowlistedFromIndex("docs/decisions/0008-per-agent-identity.md")).toBe(true);
    expect(isAllowlistedFromIndex("docs/product/completion-roadmap.md")).toBe(false);
  });

  test("treats phd-research as inactive, so its drafts never enter the link graph", () => {
    // 193 research files were reporting as orphans and their drafting links as
    // broken. They are absent from documentation-map.md on purpose, so auditing
    // them could only ever fail.
    expect(isResearchDoc("docs/phd-research/30-application/synopsis-drafts/x.md")).toBe(true);
    expect(isActiveDoc("docs/phd-research/30-application/synopsis-drafts/x.md")).toBe(false);
    // Product docs that merely mention research must stay active.
    expect(isResearchDoc("docs/product/phd-research-notes.md")).toBe(false);
    expect(isActiveDoc("docs/product/completion-roadmap.md")).toBe(true);
  });

  test("treats prep-cv as inactive, the same kind of personal material as phd-research", () => {
    expect(isResearchDoc("docs/prep-cv/star-datacore.md")).toBe(true);
    expect(isActiveDoc("docs/prep-cv/star-datacore.md")).toBe(false);
    // Only the directory is exempt, not anything that shares the prefix text.
    expect(isResearchDoc("docs/prep-cv-notes.md")).toBe(false);
  });

  test("excludes research files from the audit of a fixture tree", () => {
    const root = mkdtempSync(join(tmpdir(), "docs-audit-research-"));
    mkdirSync(join(root, "docs/phd-research/drafts"), { recursive: true });
    writeFileSync(join(root, "docs/documentation-map.md"), "# Map\n", "utf8");
    writeFileSync(
      join(root, "docs/phd-research/drafts/draft.md"),
      "[never resolves](../../nowhere.md)\n",
      "utf8",
    );

    const report = auditDocumentation(root);
    expect(report.brokenLinks).toEqual([]);
    expect(report.orphansNotInIndex).toEqual([]);
  });

  test("reports broken links and orphans for a tiny fixture tree", () => {
    const root = mkdtempSync(join(tmpdir(), "docs-audit-"));
    mkdirSync(join(root, "docs/product"), { recursive: true });
    writeFileSync(
      join(root, "docs/documentation-map.md"),
      "# Map\n\n- [active](product/active.md)\n",
      "utf8",
    );
    writeFileSync(join(root, "docs/product/active.md"), "# Active\n", "utf8");
    writeFileSync(join(root, "docs/product/missing-target.md"), "[broken](../missing.md)\n", "utf8");
    writeFileSync(join(root, "docs/product/unindexed.md"), "# Unindexed\n", "utf8");

    const indexed = extractIndexedPaths(root);
    expect(indexed.has("docs/product/active.md")).toBe(true);

    const report = auditDocumentation(root);
    expect(report.brokenLinks).toEqual([{ from: "docs/product/missing-target.md", target: "../missing.md" }]);
    expect(report.orphansNotInIndex).toEqual(["docs/product/missing-target.md", "docs/product/unindexed.md"]);
    expect(report.coveragePercent).toBe(33.3);
  });
});
