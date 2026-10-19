import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readComponentVersions, replaceBundleVersionTokens, shellVersionLine, versionTokenMap } from "./metadata";

function tempDir(): string {
  const dir = join(tmpdir(), `datacore-local-edition-bundle-${crypto.randomUUID()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function writeJson(path: string, payload: unknown): void {
  writeFileSync(path, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

describe("Local Edition bundle metadata", () => {
  test("reads component versions from package manifests", () => {
    const root = tempDir();
    try {
      const runtimePackage = join(root, "runtime-package.json");
      const coordinatorPackage = join(root, "coordinator-package.json");
      const gatewayPackage = join(root, "gateway-package.json");
      // All three services must ship at the same version because the
      // Local Edition bundle is a single unified release. Bug #13
      // (closed in 0.1.38) shipped coordinator/gateway at 0.0.0
      // while runtime was at 0.1.37 because the contract was only
      // upheld by convention; assertVersionsConsistent now enforces
      // it at read time. Mismatched-input behavior is exercised by
      // versions.test.ts; this test verifies the read-and-return path.
      writeJson(runtimePackage, { version: "1.2.3" });
      writeJson(coordinatorPackage, { version: "1.2.3" });
      writeJson(gatewayPackage, { version: "1.2.3" });

      const versions = readComponentVersions({ runtimePackage, coordinatorPackage, gatewayPackage });

      expect(versions).toEqual({ runtime: "1.2.3", coordinator: "1.2.3", gateway: "1.2.3" });
      expect(shellVersionLine(versions)).toBe("1.2.3 1.2.3 1.2.3");
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  test("replaces Local Edition version tokens across bundle files", () => {
    const root = tempDir();
    try {
      for (const relativePath of [".env.example", "USER-GUIDE.md", "manifest.json"]) {
        writeFileSync(
          join(root, relativePath),
          "runtime=__DATACORE_RUNTIME_VERSION__ coordinator=__DATACORE_COORDINATOR_VERSION__ gateway=__DATACORE_GATEWAY_VERSION__\n",
          "utf8",
        );
      }

      replaceBundleVersionTokens({
        bundleDir: root,
        versions: { runtime: "0.1.0", coordinator: "0.2.0", gateway: "0.3.0" },
      });

      expect(readFileSync(join(root, "manifest.json"), "utf8")).toBe("runtime=0.1.0 coordinator=0.2.0 gateway=0.3.0\n");
      expect(versionTokenMap({ runtime: "a", coordinator: "b", gateway: "c" })).toEqual({
        __DATACORE_RUNTIME_VERSION__: "a",
        __DATACORE_COORDINATOR_VERSION__: "b",
        __DATACORE_GATEWAY_VERSION__: "c",
      });
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});
