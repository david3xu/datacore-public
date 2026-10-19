import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import {
  EXECUTABLE_RELATIVE_PATHS,
  BUNDLED_WORKSPACE_PACKAGES,
  HOST_BRIDGE_COMPAT_SUPPORT_FILES,
  SUPPORT_RUNTIME_FILES,
  SUPPORT_FILES,
  TOP_LEVEL_TEMPLATE_FILES,
  buildArtifacts,
  resolveBuildPaths,
  shouldUseExistingImages,
} from "./build";

describe("Local Edition bundle build support", () => {
  test("derives bundle archive, checksum, and image names from component versions", () => {
    const artifacts = buildArtifacts(
      { outputRoot: "/repo/dist/local-edition" },
      { runtime: "1.2.3", coordinator: "2.3.4", gateway: "3.4.5" },
    );

    expect(artifacts).toEqual({
      bundleName: "datacore-local-edition-1.2.3",
      bundleDir: join("/repo/dist/local-edition", "datacore-local-edition-1.2.3"),
      bundleArchive: join("/repo/dist/local-edition", "datacore-local-edition-1.2.3.tar.gz"),
      bundleChecksum: join("/repo/dist/local-edition", "datacore-local-edition-1.2.3.tar.gz.sha256"),
      runtimeImage: "datacore-local-runtime:1.2.3",
      coordinatorImage: "datacore-local-coordinator:2.3.4",
      gatewayImage: "datacore-local-gateway:3.4.5",
      postgresImage: "postgres:16-alpine",
    });
  });

  test("keeps the copied file manifest aligned with Local Edition launcher support", () => {
    for (const legacyLauncher of ["codex-azure", "copilot-azure", "claude-azure", "lean-azure"]) {
      expect(TOP_LEVEL_TEMPLATE_FILES).not.toContain(legacyLauncher);
      expect(EXECUTABLE_RELATIVE_PATHS).not.toContain(legacyLauncher);
    }
    for (const legacySupport of [
      "claude-azure.ts",
      "codex-azure.ts",
      "copilot-azure.ts",
      "lean-azure.ts",
      "lean-worker-cli.ts",
      "resolve-binary.ts",
      "run-cli-worker.ts",
      "install-shim-promotion.ts",
    ]) {
      expect(SUPPORT_FILES).not.toContain(legacySupport);
    }
    expect(SUPPORT_FILES).toContain("install-config.ts");
    expect(SUPPORT_FILES).toContain("generate-litellm-config.ts");
    expect(SUPPORT_FILES).toContain("install-symlink-promotion.ts");
    expect(SUPPORT_FILES).toContain("datacore-local-memory-capture.ts");
    expect(SUPPORT_FILES).toContain("dashboard-graph.ts");
    expect(SUPPORT_FILES).toContain("launchd/start-datacore-local-login.ts");
    expect(SUPPORT_RUNTIME_FILES).not.toContain("codex-azure.js");
    expect(SUPPORT_RUNTIME_FILES).toContain("launchd/start-datacore-local-login.js");
    expect(HOST_BRIDGE_COMPAT_SUPPORT_FILES).toContain("update-worker-presence.ts");
    expect(HOST_BRIDGE_COMPAT_SUPPORT_FILES).toContain("local-runtime-state.ts");
    expect(EXECUTABLE_RELATIVE_PATHS).toContain("support/host-worker-bridge/src/start.js");
    expect(EXECUTABLE_RELATIVE_PATHS).toContain("support/launchd/start-datacore-local-login.sh");
    expect(BUNDLED_WORKSPACE_PACKAGES).toContain("platform-contracts");
    expect(BUNDLED_WORKSPACE_PACKAGES).toContain("workspace-tooling");
  });

  test("uses existing Docker images only for the explicit opt-in value", () => {
    expect(shouldUseExistingImages({ DATACORE_LOCAL_EDITION_USE_EXISTING_IMAGES: "1" })).toBe(true);
    expect(shouldUseExistingImages({ DATACORE_LOCAL_EDITION_USE_EXISTING_IMAGES: "true" })).toBe(false);
    expect(shouldUseExistingImages({})).toBe(false);
  });

  test("resolves default paths from the bundle script directory", () => {
    const paths = resolveBuildPaths("/repo/deploy/local-edition/bundle");

    expect(paths.workspaceRoot).toBe("/repo");
    expect(paths.outputRoot).toBe("/repo/dist/local-edition");
    expect(paths.templateDir).toBe("/repo/deploy/local-edition");
    expect(paths.runtimeRoot).toBe("/repo/services/runtime");
    expect(paths.coordinatorRoot).toBe("/repo/services/coordinator");
    expect(paths.gatewayRoot).toBe("/repo/services/gateway");
  });
});
