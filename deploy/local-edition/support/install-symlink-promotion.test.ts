import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { promoteCurrentSymlink } from "./install-symlink-promotion";

describe("promoteCurrentSymlink", () => {
  let root: string;
  beforeEach(() => {
    root = join(tmpdir(), `datacore-symlink-promote-${crypto.randomUUID()}`);
    mkdirSync(root, { recursive: true });
  });
  afterEach(() => {
    rmSync(root, { force: true, recursive: true });
  });

  test("creates the 'current' symlink fresh when no prior symlink exists", () => {
    const bundleDir = join(root, "datacore-local-edition-0.1.44");
    mkdirSync(bundleDir);

    const result = promoteCurrentSymlink(bundleDir);

    expect(result.promoted).toBe(true);
    expect(result.previousTarget).toBeNull();
    expect(result.currentTarget).toBe("datacore-local-edition-0.1.44");

    const currentPath = join(root, "current");
    expect(lstatSync(currentPath).isSymbolicLink()).toBe(true);
    expect(readlinkSync(currentPath)).toBe("datacore-local-edition-0.1.44");
  });

  test("atomically replaces an existing 'current' pointing at a different bundle", () => {
    const oldBundle = join(root, "datacore-local-edition-0.1.43");
    const newBundle = join(root, "datacore-local-edition-0.1.44");
    mkdirSync(oldBundle);
    mkdirSync(newBundle);
    symlinkSync("datacore-local-edition-0.1.43", join(root, "current"));

    const result = promoteCurrentSymlink(newBundle);

    expect(result.promoted).toBe(true);
    expect(result.previousTarget).toBe("datacore-local-edition-0.1.43");
    expect(result.currentTarget).toBe("datacore-local-edition-0.1.44");
    expect(readlinkSync(join(root, "current"))).toBe("datacore-local-edition-0.1.44");
  });

  test("is idempotent when 'current' already points at the requested bundle", () => {
    const bundleDir = join(root, "datacore-local-edition-0.1.44");
    mkdirSync(bundleDir);
    symlinkSync("datacore-local-edition-0.1.44", join(root, "current"));

    const result = promoteCurrentSymlink(bundleDir);

    // No write, but the function still reports the target so callers
    // can log the post-condition consistently.
    expect(result.promoted).toBe(false);
    expect(result.previousTarget).toBe("datacore-local-edition-0.1.44");
    expect(result.currentTarget).toBe("datacore-local-edition-0.1.44");
  });

  test("refuses to overwrite 'current' when it exists as a real directory", () => {
    // Safety: operator may have created /Users/.../datacore-local/current/
    // as a real directory (e.g. by `mkdir current` instead of running install).
    // We must NOT rm -rf it just because install would prefer a symlink there.
    const bundleDir = join(root, "datacore-local-edition-0.1.44");
    mkdirSync(bundleDir);
    mkdirSync(join(root, "current"));

    expect(() => promoteCurrentSymlink(bundleDir)).toThrow(
      /exists but is not a symlink/,
    );

    // And we must NOT have nuked the operator's directory.
    expect(existsSync(join(root, "current"))).toBe(true);
    expect(lstatSync(join(root, "current")).isDirectory()).toBe(true);
  });

  test("refuses to overwrite 'current' when it exists as a real file", () => {
    const bundleDir = join(root, "datacore-local-edition-0.1.44");
    mkdirSync(bundleDir);
    writeFileSync(join(root, "current"), "operator scratch\n", "utf8");

    expect(() => promoteCurrentSymlink(bundleDir)).toThrow(
      /exists but is not a symlink/,
    );

    expect(existsSync(join(root, "current"))).toBe(true);
  });

  test("uses the basename of bundleDir (not its absolute path) so the install root stays relocatable", () => {
    // If the symlink target were an absolute path, moving the install
    // root to a different parent directory would orphan 'current'.
    // Using basename keeps the install root relocatable.
    const bundleDir = join(root, "datacore-local-edition-0.1.44");
    mkdirSync(bundleDir);

    promoteCurrentSymlink(bundleDir);

    const target = readlinkSync(join(root, "current"));
    expect(target).toBe("datacore-local-edition-0.1.44");
    expect(target).not.toContain("/"); // basename only, no path separators
    expect(target).not.toContain(root); // not an absolute path
  });
});
