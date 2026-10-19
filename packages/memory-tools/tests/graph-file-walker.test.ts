import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { normalizeGraphRelativePath, walkGraphFiles } from "../src/graph/file-walker.ts";

describe("graph file walker", () => {
  let root: string;

  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  test("walks matching files in sorted order and skips generated directories", () => {
    root = mkdtempSync(join(tmpdir(), "graph-file-walker-"));
    const files = [
      "docs/z.md",
      "docs/a.md",
      "src/app.tsx",
      "src/core.ts",
      "src/ignored.tsx.bak",
      "node_modules/dependency/index.ts",
      "dist/generated.md",
      "coverage/report.ts",
      ".git/config.md",
      ".tmp/staged.ts",
    ];
    for (const path of files) {
      const absolutePath = join(root, path);
      mkdirSync(dirname(absolutePath), { recursive: true });
      writeFileSync(absolutePath, "fixture\n", "utf8");
    }

    expect(walkGraphFiles(root, [".md"])).toEqual([
      join(root, "docs/a.md"),
      join(root, "docs/z.md"),
    ]);
    expect(walkGraphFiles(root, [".ts", ".tsx"])).toEqual([
      join(root, "src/app.tsx"),
      join(root, "src/core.ts"),
    ]);
  });

  test("returns no files when the root cannot be read", () => {
    root = join(tmpdir(), `graph-file-walker-missing-${crypto.randomUUID()}`);
    expect(walkGraphFiles(root, [".md"])).toEqual([]);
  });

  test("normalizes paths relative to the project root with portable separators", () => {
    const projectRoot = join(tmpdir(), "memory-tools-project");
    expect(normalizeGraphRelativePath(projectRoot, join(projectRoot, "src", "feature.ts"))).toBe("src/feature.ts");
  });
});
