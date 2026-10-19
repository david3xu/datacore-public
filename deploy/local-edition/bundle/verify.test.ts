import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SUPPORT_RUNTIME_FILES } from "./build";
import {
  REQUIRED_BUNDLE_FILES,
  RUNTIME_BUILD_FILES,
  SHELL_SYNTAX_FILES,
  findLatestBundle,
  parseBundleDirArg,
  validateManifestPayload,
} from "./verify";

function tempDir(): string {
  const dir = join(tmpdir(), `datacore-local-edition-verify-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe("Local Edition bundle verify support", () => {
  test("shares runtime support manifest with the bundle builder", () => {
    const supportJsFiles = SUPPORT_RUNTIME_FILES.filter((path) => path.endsWith(".js")).map((path) => `support/${path}`);

    expect(RUNTIME_BUILD_FILES).toEqual(supportJsFiles);
    for (const legacyLauncher of ["codex-azure.js", "copilot-azure.js", "claude-azure.js", "lean-azure.js"]) {
      expect(REQUIRED_BUNDLE_FILES).not.toContain(`support/${legacyLauncher}`);
    }
    for (const legacySupport of [
      "support/lean-worker-cli.js",
      "support/resolve-binary.js",
      "support/run-cli-worker.js",
      "support/install-shim-promotion.js",
    ]) {
      expect(REQUIRED_BUNDLE_FILES).not.toContain(legacySupport);
    }
    expect(REQUIRED_BUNDLE_FILES).toContain("support/generate-litellm-config.js");
    expect(REQUIRED_BUNDLE_FILES).toContain("support/install-symlink-promotion.js");
    expect(REQUIRED_BUNDLE_FILES).toContain("images/postgres.tar");
    expect(SHELL_SYNTAX_FILES).toContain("support/launchd/start-datacore-local-login.sh");
    expect(RUNTIME_BUILD_FILES).toContain("support/launchd/start-datacore-local-login.js");
  });

  test("finds the lexicographically latest built bundle directory", () => {
    const root = tempDir();
    try {
      mkdirSync(join(root, "datacore-local-edition-1.0.0"));
      mkdirSync(join(root, "datacore-local-edition-2.0.0"));

      expect(findLatestBundle(root)).toBe(join(root, "datacore-local-edition-2.0.0"));
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("bundle-dir arg parsing preserves explicit path and missing-build behavior", () => {
    expect(parseBundleDirArg(["/tmp/bundle"], { scriptDir: "/repo/deploy/local-edition/bundle", workspaceRoot: "/repo", outputRoot: "/missing" })).toBe("/tmp/bundle");
    expect(() => parseBundleDirArg([], { scriptDir: "/repo/deploy/local-edition/bundle", workspaceRoot: "/repo", outputRoot: "/missing" })).toThrow(
      "No Local Edition bundle directory found. Build one first.",
    );
    expect(() => parseBundleDirArg(["one", "two"], { scriptDir: "/repo/deploy/local-edition/bundle", workspaceRoot: "/repo", outputRoot: "/missing" })).toThrow("usage");
  });

  test("validates manifest shape required by the verifier", () => {
    expect(() =>
      validateManifestPayload({
        product: "Datacore",
        version: "1.0.0",
        components: { runtime: "1", coordinator: "2", gateway: "3" },
        images: { runtime: "r", coordinator: "c", gateway: "g", postgres: "p" },
      }),
    ).not.toThrow();

    expect(() => validateManifestPayload({ version: "1.0.0" })).toThrow("manifest missing product");
    expect(() =>
      validateManifestPayload({
        product: "Datacore",
        version: "1.0.0",
        components: { runtime: "1", coordinator: "2", gateway: "3" },
        images: { runtime: "r", coordinator: "c", gateway: "g" },
      }),
    ).toThrow("manifest missing images.postgres");
  });
});
