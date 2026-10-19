import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { pathParts, walkFiles } from "../src/files.ts";

describe("filesystem helpers", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "operator-diagnostics-files-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  test("returns nested files and follows symlinks by default", () => {
    const target = join(root, "target");
    mkdirSync(join(target, "nested"), { recursive: true });
    writeFileSync(join(target, "nested", "result.txt"), "ok");
    symlinkSync(target, join(root, "linked"), "dir");

    expect(walkFiles(root).sort()).toEqual([
      join(root, "linked", "nested", "result.txt"),
      join(root, "target", "nested", "result.txt"),
    ]);
    expect(walkFiles(join(root, "missing"))).toEqual([]);
  });

  test("returns symlinks as leaf entries when following is disabled", () => {
    const target = join(root, "target");
    mkdirSync(target);
    writeFileSync(join(target, "result.txt"), "ok");
    symlinkSync(target, join(root, "linked"), "dir");

    expect(walkFiles(root, { followSymlinks: false }).sort()).toEqual([
      join(root, "linked"),
      join(root, "target", "result.txt"),
    ]);
  });

  test("retains dangling symlinks when following is disabled", () => {
    const broken = join(root, "broken");
    symlinkSync("missing-target", broken);

    expect(walkFiles(root, { followSymlinks: false })).toEqual([broken]);
    expect(() => walkFiles(root)).toThrow();
  });

  test("applies skipped path prefixes and splits either path separator", () => {
    mkdirSync(join(root, "generated"), { recursive: true });
    mkdirSync(join(root, "source"), { recursive: true });
    writeFileSync(join(root, "generated", "state.json"), "{}");
    writeFileSync(join(root, "source", "main.ts"), "export {};");

    expect(walkFiles(root, { skipPrefixes: [[...pathParts(root), "generated"]] })).toEqual([
      join(root, "source", "main.ts"),
    ]);
    expect(pathParts("one\\two/three")).toEqual(["one", "two", "three"]);
  });
});
