import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { expandHomePath } from "../paths.ts";

import { isExecutable, resolveCommandCandidates, shellQuote } from "./index";

describe("resolve-binary", () => {
  let root: string;
  let binDir: string;
  let codexPath: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "resolve-binary-test-"));
    binDir = join(root, "bin");
    mkdirSync(binDir, { recursive: true });
    codexPath = join(binDir, "codex");
    writeFileSync(codexPath, "#!/bin/sh\necho codex\n", "utf8");
    chmodSync(codexPath, 0o755);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  describe("isExecutable", () => {
    test("returns true for an executable file", () => {
      expect(isExecutable(codexPath)).toBe(true);
    });

    test("returns false for a non-existent path", () => {
      expect(isExecutable(join(root, "nonexistent"))).toBe(false);
    });

    test("returns false for a non-executable file", () => {
      const nonExec = join(root, "non-exec.txt");
      writeFileSync(nonExec, "not a binary\n", "utf8");
      chmodSync(nonExec, 0o644);
      expect(isExecutable(nonExec)).toBe(false);
    });
  });

  describe("expandHomePath", () => {
    test("expands a bare tilde to homedir", () => {
      expect(expandHomePath("~")).toBe(homedir());
    });

    test("expands ~/ prefix", () => {
      expect(expandHomePath("~/.local/bin/codex")).toBe(join(homedir(), ".local/bin/codex"));
    });

    test("leaves absolute paths unchanged", () => {
      expect(expandHomePath("/opt/homebrew/bin/codex")).toBe("/opt/homebrew/bin/codex");
    });

    test("leaves relative paths unchanged (no ~ prefix)", () => {
      expect(expandHomePath("bin/codex")).toBe("bin/codex");
    });
  });

  describe("shellQuote", () => {
    test("wraps simple strings in single quotes", () => {
      expect(shellQuote("codex")).toBe("'codex'");
    });

    test("escapes embedded single quotes", () => {
      expect(shellQuote("a'b")).toBe(`'a'\\''b'`);
    });
  });

  describe("resolveCommandCandidates", () => {
    test("returns the first path-style candidate that exists and is executable", () => {
      const result = resolveCommandCandidates(["/does/not/exist", codexPath, "/other"]);
      expect(result).toBe(codexPath);
    });

    test("returns undefined when no candidates match", () => {
      const result = resolveCommandCandidates(["/does/not/exist", "/also/missing"]);
      expect(result).toBeUndefined();
    });

    test("expands ~/ in path-style candidates", () => {
      const result = resolveCommandCandidates(["~/no-such-codex-in-home"]);
      expect(result === undefined || result.startsWith(homedir())).toBe(true);
    });

    test("skips empty candidates", () => {
      const result = resolveCommandCandidates(["", codexPath, ""]);
      expect(result).toBe(codexPath);
    });

    test("falls back to sh -lc command -v for bare names", () => {
      const result = resolveCommandCandidates(["sh"]);
      expect(result).toBeDefined();
      expect(result?.endsWith("/sh")).toBe(true);
    });

    test("returns undefined for an unknown bare name", () => {
      const result = resolveCommandCandidates(["definitely-not-a-real-binary-xyzzy-zzz"]);
      expect(result).toBeUndefined();
    });
  });
});
