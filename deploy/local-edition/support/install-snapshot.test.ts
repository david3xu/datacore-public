import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import {
  LAST_GOOD_BUNDLE_FILENAME,
  readLastGoodBundle,
  writeLastGoodBundle,
} from "./install-snapshot";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { force: true, recursive: true });
});

function tempHome(): string {
  const dir = mkdtempSync(join(tmpdir(), "install-snapshot-test-"));
  tempDirs.push(dir);
  return dir;
}

describe("install-snapshot", () => {
  describe("write -> read roundtrip", () => {
    test("real (non-symlinked) bundle path round-trips unchanged", () => {
      const home = tempHome();
      // Use a real on-disk path so realpath resolves to the input
      // unchanged. (A purely-fabricated path triggers the realpath
      // fallback branch, which is exercised in a separate test.)
      const bundleDir = mkdtempSync(join(tmpdir(), "install-snapshot-bundle-"));
      tempDirs.push(bundleDir);
      writeLastGoodBundle(home, bundleDir);
      // Compare against realpath-resolved bundleDir because on macOS
      // /tmp is itself a symlink to /private/tmp. The snapshot module
      // resolves through that symlink at write time (correctly), so
      // the test's expected value must do the same.
      expect(readLastGoodBundle(home)).toBe(realpathSync(bundleDir));
    });

    test("subsequent write overwrites the previous value", () => {
      const home = tempHome();
      const b1 = mkdtempSync(join(tmpdir(), "install-snapshot-bundle-"));
      const b2 = mkdtempSync(join(tmpdir(), "install-snapshot-bundle-"));
      tempDirs.push(b1, b2);
      writeLastGoodBundle(home, b1);
      writeLastGoodBundle(home, b2);
      expect(readLastGoodBundle(home)).toBe(realpathSync(b2));
    });

    test("file written at the canonical filename in DATACORE_HOME", () => {
      const home = tempHome();
      const bundleDir = mkdtempSync(join(tmpdir(), "install-snapshot-bundle-"));
      tempDirs.push(bundleDir);
      writeLastGoodBundle(home, bundleDir);
      const path = join(home, LAST_GOOD_BUNDLE_FILENAME);
      expect(existsSync(path)).toBe(true);
      // On-disk format: resolved path followed by single newline.
      // Pin this so a future change accidentally writing CRLF or no
      // newline shows up as a test failure rather than an invisible
      // format drift that breaks operator-side tooling. Resolved
      // path because realpath canonicalises /tmp → /private/tmp on
      // macOS at write time.
      expect(readFileSync(path, "utf8")).toBe(realpathSync(bundleDir) + "\n");
    });
  });

  describe("symlink resolution at write time", () => {
    test("symlinked bundleDir is resolved to the real target before recording", () => {
      // This is the central correctness guarantee. The install
      // invokes itself via `./current/install-datacore-local.sh`
      // where `current` is a symlink to the versioned bundle dir.
      // If we naively store the bundleDir string ('current'), the
      // snapshot becomes a moving target the next time install flips
      // the symlink to a new bundle. By resolving symlinks at write
      // time, the snapshot pins the versioned dir name and stays
      // valid across symlink flips.
      const home = tempHome();
      const parent = mkdtempSync(join(tmpdir(), "install-snapshot-parent-"));
      tempDirs.push(parent);
      const versionedDir = join(parent, "datacore-local-edition-9.9.9");
      mkdirSync(versionedDir);
      const symlinkPath = join(parent, "current");
      symlinkSync(versionedDir, symlinkPath, "dir");

      // Write using the symlink path.
      writeLastGoodBundle(home, symlinkPath);

      // Read should return the *resolved* target, not the symlink path.
      // realpath-resolve versionedDir for the same /tmp → /private/tmp
      // reason as above.
      const recorded = readLastGoodBundle(home);
      expect(recorded).not.toBe(symlinkPath);
      expect(recorded).toBe(realpathSync(versionedDir));
      expect(recorded).toContain("datacore-local-edition-9.9.9");
    });

    test("non-existent path falls back to the input unchanged (safeRealpath behavior)", () => {
      const home = tempHome();
      const bogus = "/this/path/does/not/exist/anywhere";
      writeLastGoodBundle(home, bogus);
      // realpathSync throws ENOENT; safeRealpath returns input unchanged.
      // The snapshot records the input as given.
      expect(readLastGoodBundle(home)).toBe(bogus);
    });
  });

  describe("read with no snapshot", () => {
    test("returns null when DATACORE_HOME doesn't contain the snapshot file", () => {
      const home = tempHome();
      expect(readLastGoodBundle(home)).toBeNull();
    });

    test("returns null when DATACORE_HOME is empty string", () => {
      expect(readLastGoodBundle("")).toBeNull();
    });

    test("returns null when snapshot file exists but contains only whitespace", () => {
      const home = tempHome();
      writeFileSync(join(home, LAST_GOOD_BUNDLE_FILENAME), "\n\n", "utf8");
      expect(readLastGoodBundle(home)).toBeNull();
    });
  });

  describe("write creates DATACORE_HOME if missing", () => {
    test("mkdir -p semantics for the parent dir", () => {
      const home = tempHome();
      const bundleDir = mkdtempSync(join(tmpdir(), "install-snapshot-bundle-"));
      tempDirs.push(bundleDir);
      const nested = join(home, "datacore-data-subdir");
      // nested doesn't exist; write should create it.
      writeLastGoodBundle(nested, bundleDir);
      expect(existsSync(join(nested, LAST_GOOD_BUNDLE_FILENAME))).toBe(true);
      expect(readLastGoodBundle(nested)).toBe(realpathSync(bundleDir));
    });
  });

  describe("input validation", () => {
    test("write throws on empty datacoreHome", () => {
      expect(() => writeLastGoodBundle("", "/bundle")).toThrow(/datacoreHome must be non-empty/);
    });

    test("write throws on empty bundleDir", () => {
      const home = tempHome();
      expect(() => writeLastGoodBundle(home, "")).toThrow(/bundleDir must be non-empty/);
    });
  });

  describe("operator hand-editing survives", () => {
    test("hand-edited file (no trailing newline) reads back exactly", () => {
      // Pin the contract: if an operator opens .last-good-bundle in
      // an editor and saves without a trailing newline, the read
      // returns their value, not silently re-normalised.
      const home = tempHome();
      writeFileSync(join(home, LAST_GOOD_BUNDLE_FILENAME), "/manually-set-bundle", "utf8");
      expect(readLastGoodBundle(home)).toBe("/manually-set-bundle");
    });

    test("internal whitespace is preserved (no silent trimming)", () => {
      const home = tempHome();
      // Paths could conceivably contain spaces. Pin that we don't
      // trim or alter them on read.
      writeFileSync(join(home, LAST_GOOD_BUNDLE_FILENAME), "/Applications/datacore local/edition", "utf8");
      expect(readLastGoodBundle(home)).toBe("/Applications/datacore local/edition");
    });
  });
});
