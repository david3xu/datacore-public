import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, test } from "bun:test";

const RUNTIME_ROOT = join(import.meta.dir, "..", "..", "..");
const REPO_ROOT = join(RUNTIME_ROOT, "..", "..");
const MANIFEST_ROOTS = [
  join(REPO_ROOT, "packages"),
  join(REPO_ROOT, "services"),
] as const;
const WORKFLOW_PATHS = [
  ".github/workflows/product-health.yml",
  ".github/workflows/runtime-check.yml",
  ".github/workflows/runtime-release-bar.yml",
  ".github/workflows/runtime-publish.yml",
] as const;
const PLATFORM_CONTRACT_WORKFLOW_PATHS = [
  ".github/workflows/runtime-check.yml",
  ".github/workflows/runtime-release-bar.yml",
  ".github/workflows/runtime-publish.yml",
  ".github/workflows/coordinator-quickstart-proof.yml",
  ".github/workflows/coordinator-runtime-compatibility.yml",
  ".github/workflows/gateway-runtime-compatibility.yml",
] as const;
const DOCKERFILE_PATHS = [
  "services/coordinator/Dockerfile",
  "services/gateway/Dockerfile",
  "services/runtime/Dockerfile",
] as const;
const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;

interface PackageManifest {
  readonly name?: string;
  readonly scripts?: Record<string, string>;
  readonly dependencies?: Record<string, string>;
  readonly devDependencies?: Record<string, string>;
  readonly optionalDependencies?: Record<string, string>;
  readonly peerDependencies?: Record<string, string>;
}

function listPackageManifestPaths(root: string): string[] {
  return readdirSync(root)
    .map((entry) => join(root, entry))
    .filter((path) => statSync(path).isDirectory())
    .map((path) => join(path, "package.json"))
    .filter((path) => existsSync(path) && statSync(path).isFile());
}

function readManifest(path: string): PackageManifest {
  return JSON.parse(readFileSync(path, "utf8")) as PackageManifest;
}

describe("workspace authority invariants", () => {
  test("internal package dependencies use workspace protocol only", () => {
    const violations: string[] = [];

    for (const root of MANIFEST_ROOTS) {
      for (const manifestPath of listPackageManifestPaths(root)) {
        const manifest = readManifest(manifestPath);
        for (const field of DEPENDENCY_FIELDS) {
          const deps = manifest[field] ?? {};
          for (const [name, spec] of Object.entries(deps)) {
            if (!name.startsWith("@datacore/")) {
              continue;
            }

            if (spec !== "workspace:*") {
              violations.push(
                `${relative(REPO_ROOT, manifestPath)} -> ${field}.${name}=${JSON.stringify(spec)}`,
              );
            }
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });

  test("root scripts, CI, and Dockerfiles use the workspace install authority", () => {
    const rootManifest = readManifest(join(REPO_ROOT, "package.json"));
    const scripts = rootManifest.scripts ?? {};

    expect(scripts["install:workspace"]).toBe("bash scripts/sync-workspace-install.sh");
    expect(scripts["install:workspace:clean"]).toBe(
      "bash scripts/sync-workspace-install.sh --clean-only",
    );
    expect(scripts["install:workspace:update"]).toBe(
      "bash scripts/sync-workspace-install.sh --update-lock",
    );

    for (const relPath of WORKFLOW_PATHS) {
      const content = readFileSync(join(REPO_ROOT, relPath), "utf8");
      expect(content).toContain("bun run install:workspace");
      expect(content).not.toContain("bun install --frozen-lockfile");
      expect(content).not.toContain("services/runtime/bun.lock");
      expect(content).not.toContain("services/coordinator/bun.lock");
      expect(content).not.toContain("services/gateway/bun.lock");
    }

    const releaseBarWorkflow = readFileSync(
      join(REPO_ROOT, ".github/workflows/runtime-release-bar.yml"),
      "utf8",
    );
    expect(releaseBarWorkflow).toContain(
      "docker build -f services/runtime/Dockerfile -t datacore:release-bar .",
    );

    const publishWorkflow = readFileSync(
      join(REPO_ROOT, ".github/workflows/runtime-publish.yml"),
      "utf8",
    );
    expect(publishWorkflow).toContain("context: .");
    expect(publishWorkflow).toContain("file: services/runtime/Dockerfile");

    for (const relPath of DOCKERFILE_PATHS) {
      const content = readFileSync(join(REPO_ROOT, relPath), "utf8");
      expect(content).toContain("COPY package.json bun.lock");
      expect(content).toContain("RUN bun install --frozen-lockfile");
      expect(content).not.toContain("services/runtime/bun.lock");
      expect(content).not.toContain("services/coordinator/bun.lock");
      expect(content).not.toContain("services/gateway/bun.lock");
    }
  });

  test("platform-shared contract authority is package-backed", () => {
    for (const relPath of PLATFORM_CONTRACT_WORKFLOW_PATHS) {
      const content = readFileSync(join(REPO_ROOT, relPath), "utf8");
      expect(content).toContain("packages/platform-contracts/**");
      expect(content).not.toContain("services/shared/contracts/**");
    }

    const runtimeDockerfile = readFileSync(
      join(REPO_ROOT, "services/runtime/Dockerfile"),
      "utf8",
    );
    expect(runtimeDockerfile).toContain("COPY packages/platform-contracts /app/packages/platform-contracts");
    expect(runtimeDockerfile).toContain(
      "DATACORE_PLATFORM_CONTRACTS_ROOT=/app/packages/platform-contracts/contracts",
    );
    expect(runtimeDockerfile).not.toContain("services/shared/contracts");

    const runtimeValidation = readFileSync(
      join(REPO_ROOT, "services/runtime/src/platform/validation/index.ts"),
      "utf8",
    );
    expect(runtimeValidation).toContain("createSharedSchemaAssets()");
    expect(runtimeValidation).not.toContain("../shared/contracts");
    expect(runtimeValidation).not.toContain("shared/contracts");
    expect(runtimeValidation).not.toContain("packages/platform-contracts/contracts");

    const runtimeOpenApi = readFileSync(
      join(REPO_ROOT, "services/runtime/contracts/http/openapi.yaml"),
      "utf8",
    );
    expect(runtimeOpenApi).toContain("./_generated/platform-audit-events/");
    expect(runtimeOpenApi).not.toContain("../../../shared/contracts/audit-events/");
    expect(runtimeOpenApi).not.toContain(
      "../../../../packages/platform-contracts/contracts/audit-events/",
    );
    expect(
      existsSync(
        join(
          REPO_ROOT,
          "services/runtime/contracts/http/_generated/platform-audit-events/gateway_usage_recorded.json",
        ),
      ),
    ).toBe(true);
  });
});
