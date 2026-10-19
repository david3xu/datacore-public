#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { replaceBundleVersionTokens } from "./tokens";
import type { ComponentVersions } from "./types";
import { readComponentVersions } from "./versions";

const POSTGRES_IMAGE = "postgres:16-alpine";

export const TOP_LEVEL_TEMPLATE_FILES = [
  ".env.example",
  "azure-cli.env.example",
  "coordinator.env.example",
  "gateway.env.example",
  "pricing-per-model.example.json",
  "docker-compose.yml",
  "install-datacore-local.sh",
  "start-datacore-local.sh",
  "stop-datacore-local.sh",
  "tail-datacore-local.sh",
  "status-datacore-local.sh",
  "datacore-status.sh",
  "start-dashboard.sh",
  "stop-dashboard.sh",
  "start-host-worker-bridge.sh",
  "stop-host-worker-bridge.sh",
  "start-cost-middleware.sh",
  "stop-cost-middleware.sh",
  "backup-datacore-local.sh",
  "restore-datacore-local.sh",
  "rotate-provider-keys.sh",
  "uninstall-datacore-local.sh",
  "update-datacore-local.sh",
  "connect-claude-code.sh",
  "write-claude-desktop-config.sh",
  "install-macos-login-agent.sh",
  "doctor.sh",
  "manifest.json",
] as const;

export const SUPPORT_FILES = [
  "claude-desktop-datacore-mcp.sh",
  "claude-desktop-datacore-mcp.ts",
  "datacore-local-mcp-bridge.sh",
  "datacore-local-mcp-bridge.ts",
  "datacore-local-memory-capture.sh",
  "datacore-local-memory-capture.ts",
  "backup-datacore-local.ts",
  "connect-claude-code.ts",
  "update-worker-presence.ts",
  "config-files.ts",
  "local-bundle-paths.ts",
  "local-compose.ts",
  "local-defaults.ts",
  "local-edition-utils.ts",
  "local-edition-env.ts",
  "local-loopback.ts",
  "local-runtime-state.ts",
  "mcp-launcher-probe.ts",
  "datacore-status.ts",
  "dashboard-server.ts",
  "doctor.ts",
  "doctor-cli.ts",
  "doctor-options.ts",
  "doctor-gate.ts",
  "install-preflight.ts",
  "generate-litellm-config.ts",
  "install-symlink-promotion.ts",
  "install-snapshot.ts",
  "litellm-cost-middleware.ts",
  "start-cost-middleware.ts",
  "stop-cost-middleware.ts",
  "install-config.ts",
  "install-datacore-local.ts",
  "install-macos-login-agent.ts",
  "restore-datacore-local.ts",
  "rotate-provider-keys.ts",
  "run-datacore-status.ts",
  "start-datacore-local.ts",
  "start-dashboard.ts",
  "start-host-worker-bridge.ts",
  "status-datacore-local.ts",
  "tail-datacore-local.ts",
  "stop-datacore-local.ts",
  "stop-dashboard.ts",
  "stop-helper-process.ts",
  "stop-host-worker-bridge.ts",
  "uninstall-datacore-local.ts",
  "update-datacore-local.ts",
  "write-claude-desktop-config.ts",
  "capture-memory-observation.ts",
  "compress-memory-observations.ts",
  "dashboard-graph.ts",
  "memory-compression-worker.ts",
  "launchd/start-datacore-local-login.sh",
  "launchd/start-datacore-local-login.ts",
] as const;

export const HOST_BRIDGE_COMPAT_SUPPORT_FILES = [
  "local-runtime-state.ts",
  "update-worker-presence.ts",
] as const;

export function supportRuntimePath(relativePath: string): string {
  return relativePath.endsWith(".ts") ? relativePath.replace(/\.ts$/, ".js") : relativePath;
}

export const SUPPORT_RUNTIME_FILES = SUPPORT_FILES.map((relativePath) => supportRuntimePath(relativePath));

export const EXECUTABLE_RELATIVE_PATHS = [
  "install-datacore-local.sh",
  "install-macos-login-agent.sh",
  "doctor.sh",
  "start-datacore-local.sh",
  "stop-datacore-local.sh",
  "tail-datacore-local.sh",
  "status-datacore-local.sh",
  "datacore-status.sh",
  "start-dashboard.sh",
  "stop-dashboard.sh",
  "start-host-worker-bridge.sh",
  "stop-host-worker-bridge.sh",
  "start-cost-middleware.sh",
  "stop-cost-middleware.sh",
  "backup-datacore-local.sh",
  "restore-datacore-local.sh",
  "rotate-provider-keys.sh",
  "uninstall-datacore-local.sh",
  "update-datacore-local.sh",
  "connect-claude-code.sh",
  "write-claude-desktop-config.sh",
  "support/claude-desktop-datacore-mcp.sh",
  "support/datacore-local-mcp-bridge.sh",
  "support/datacore-local-memory-capture.sh",
  "support/update-worker-presence.js",
  "support/config-files.js",
  "support/local-edition-utils.js",
  "support/mcp-launcher-probe.js",
  "support/datacore-status.js",
  "support/tail-datacore-local.js",
  "support/dashboard-server.js",
  "support/install-config.js",
  "support/generate-litellm-config.js",
  "support/install-symlink-promotion.js",
  "support/host-worker-bridge/bin/start.sh",
  "support/host-worker-bridge/src/start.js",
  "support/capture-memory-observation.js",
  "support/compress-memory-observations.js",
  "support/memory-compression-worker.js",
  "support/launchd/start-datacore-local-login.sh",
  "support/launchd/start-datacore-local-login.js",
] as const;

export const BUNDLED_WORKSPACE_PACKAGES = [
  "memory-tools",
  "workspace-tooling",
  "lifecycle-vocabulary",
  "runtime-contracts",
  "platform-contracts",
] as const;

export interface BuildPaths {
  readonly scriptDir: string;
  readonly workspaceRoot: string;
  readonly outputRoot: string;
  readonly templateDir: string;
  readonly guideSource: string;
  readonly quickstartSource: string;
  readonly runtimeRoot: string;
  readonly coordinatorRoot: string;
  readonly gatewayRoot: string;
}

export interface BuildArtifacts {
  readonly bundleName: string;
  readonly bundleDir: string;
  readonly bundleArchive: string;
  readonly bundleChecksum: string;
  readonly runtimeImage: string;
  readonly coordinatorImage: string;
  readonly gatewayImage: string;
  readonly postgresImage: string;
}

export type CommandRunner = (command: string, args: readonly string[]) => void;

export function resolveBuildPaths(scriptDir = dirname(fileURLToPath(import.meta.url))): BuildPaths {
  const workspaceRoot = resolve(scriptDir, "../../..");
  return {
    scriptDir,
    workspaceRoot,
    outputRoot: join(workspaceRoot, "dist/local-edition"),
    templateDir: join(workspaceRoot, "deploy/local-edition"),
    guideSource: join(workspaceRoot, "docs/operations/local-edition-user-guide.md"),
    quickstartSource: join(workspaceRoot, "docs/operations/local-edition-quickstart.md"),
    runtimeRoot: join(workspaceRoot, "services/runtime"),
    coordinatorRoot: join(workspaceRoot, "services/coordinator"),
    gatewayRoot: join(workspaceRoot, "services/gateway"),
  };
}

export function buildArtifacts(paths: Pick<BuildPaths, "outputRoot">, versions: ComponentVersions): BuildArtifacts {
  const bundleName = `datacore-local-edition-${versions.runtime}`;
  return {
    bundleName,
    bundleDir: join(paths.outputRoot, bundleName),
    bundleArchive: join(paths.outputRoot, `${bundleName}.tar.gz`),
    bundleChecksum: join(paths.outputRoot, `${bundleName}.tar.gz.sha256`),
    runtimeImage: `datacore-local-runtime:${versions.runtime}`,
    coordinatorImage: `datacore-local-coordinator:${versions.coordinator}`,
    gatewayImage: `datacore-local-gateway:${versions.gateway}`,
    postgresImage: POSTGRES_IMAGE,
  };
}

export function shouldUseExistingImages(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.DATACORE_LOCAL_EDITION_USE_EXISTING_IMAGES === "1";
}

function runCommand(command: string, args: readonly string[]): void {
  const result = spawnSync(command, [...args], { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed with exit code ${result.status ?? `signal ${result.signal}`}`);
  }
}

function requireCommand(command: string): void {
  const result = spawnSync("sh", ["-lc", "command -v \"$1\" >/dev/null 2>&1", "sh", command], { stdio: "ignore" });
  if (result.status !== 0) throw new Error(`Required command not found: ${command}`);
}

function writeChecksum(artifacts: BuildArtifacts): void {
  const result = spawnSync("shasum", ["-a", "256", artifacts.bundleArchive], { encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`shasum -a 256 ${artifacts.bundleArchive} failed with exit code ${result.status ?? `signal ${result.signal}`}`);
  }
  writeFileSync(artifacts.bundleChecksum, result.stdout, "utf8");
}

function writeBundleArchive(paths: BuildPaths, artifacts: BuildArtifacts): void {
  const archiveName = basename(artifacts.bundleArchive);
  const result = spawnSync(
    "tar",
    ["-czf", archiveName, artifacts.bundleName],
    {
      cwd: paths.outputRoot,
      stdio: "inherit",
    },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`tar -czf ${archiveName} ${artifacts.bundleName} failed with exit code ${result.status ?? `signal ${result.signal}`}`);
  }
  if (!existsSync(artifacts.bundleArchive)) {
    throw new Error(`Expected Local Edition archive was not created: ${artifacts.bundleArchive}`);
  }
}

function requireImage(image: string, runner: CommandRunner): void {
  runner("docker", ["image", "inspect", image]);
}

function buildBunRuntimeArtifact(entrypoint: string, outfile: string, runner: CommandRunner): void {
  mkdirSync(dirname(outfile), { recursive: true });
  runner("bun", ["build", entrypoint, "--target=bun", "--minify", "--outfile", outfile]);
}

function buildRuntimeImage(paths: BuildPaths, image: string, runner: CommandRunner): void {
  runner("docker", ["build", "--no-cache", "-f", join(paths.runtimeRoot, "Dockerfile"), "-t", image, paths.workspaceRoot]);
}

function prepareBundleDirectory(artifacts: BuildArtifacts): void {
  rmSync(dirname(artifacts.bundleDir), { force: true, recursive: true });
  mkdirSync(join(artifacts.bundleDir, "images"), { recursive: true });
  mkdirSync(join(artifacts.bundleDir, "lib"), { recursive: true });
  mkdirSync(join(artifacts.bundleDir, "generated"), { recursive: true });
  mkdirSync(join(artifacts.bundleDir, "support/launchd"), { recursive: true });
  mkdirSync(join(artifacts.bundleDir, "support/host-worker-bridge"), { recursive: true });
  mkdirSync(join(artifacts.bundleDir, "support/host-worker-bridge/src"), { recursive: true });
}

function copyBundleFiles(paths: BuildPaths, artifacts: BuildArtifacts, runner: CommandRunner): void {
  for (const relativePath of TOP_LEVEL_TEMPLATE_FILES) {
    copyFileSync(join(paths.templateDir, relativePath), join(artifacts.bundleDir, relativePath));
  }

  copyFileSync(paths.guideSource, join(artifacts.bundleDir, "USER-GUIDE.md"));
  copyFileSync(paths.quickstartSource, join(artifacts.bundleDir, "QUICKSTART.md"));
  copyFileSync(join(paths.runtimeRoot, "EULA.md"), join(artifacts.bundleDir, "EULA.md"));
  copyFileSync(join(paths.runtimeRoot, "LICENSE"), join(artifacts.bundleDir, "LICENSE"));
  mkdirSync(join(artifacts.bundleDir, "RELEASES"), { recursive: true });
  copyFileSync(
    join(paths.runtimeRoot, "RELEASES", `${artifacts.runtimeImage.split(":")[1]}.md`),
    join(artifacts.bundleDir, "RELEASES", `${artifacts.runtimeImage.split(":")[1]}.md`),
  );
  for (const relativePath of SUPPORT_FILES) {
    const source = join(paths.templateDir, "support", relativePath);
    const target = join(artifacts.bundleDir, "support", supportRuntimePath(relativePath));
    if (relativePath.endsWith(".ts")) {
      buildBunRuntimeArtifact(source, target, runner);
    } else {
      copyFileSync(source, target);
    }
  }

  cpSync(join(paths.templateDir, "dashboard"), join(artifacts.bundleDir, "dashboard"), { recursive: true });

  cpSync(join(paths.workspaceRoot, "deploy/host-worker-bridge/bin"), join(artifacts.bundleDir, "support/host-worker-bridge/bin"), {
    recursive: true,
  });
  buildBunRuntimeArtifact(
    join(paths.workspaceRoot, "deploy/host-worker-bridge/src/start.ts"),
    join(artifacts.bundleDir, "support/host-worker-bridge/src/start.js"),
    runner,
  );
  buildBunRuntimeArtifact(
    join(paths.workspaceRoot, "deploy/host-worker-bridge/src/bridge.ts"),
    join(artifacts.bundleDir, "support/host-worker-bridge/src/bridge.js"),
    runner,
  );
  writeFileSync(
    join(artifacts.bundleDir, "support/host-worker-bridge/bin/start.sh"),
    "#!/bin/sh\nset -eu\n\nSCRIPT_DIR=$(CDPATH= cd -- \"$(dirname \"$0\")\" && pwd)\nBRIDGE_ROOT=$(CDPATH= cd -- \"$SCRIPT_DIR/..\" && pwd)\n\nexec bun \"$BRIDGE_ROOT/src/start.js\" \"$@\"\n",
    "utf8",
  );

  for (const relativePath of EXECUTABLE_RELATIVE_PATHS) {
    chmodSync(join(artifacts.bundleDir, relativePath), 0o755);
  }
}

export function buildLocalEditionBundle(
  paths: BuildPaths = resolveBuildPaths(),
  env: NodeJS.ProcessEnv = process.env,
  runner: CommandRunner = runCommand,
): BuildArtifacts {
  requireCommand("docker");
  requireCommand("bun");
  requireCommand("tar");
  requireCommand("shasum");

  const versions = readComponentVersions({
    runtimePackage: join(paths.runtimeRoot, "package.json"),
    coordinatorPackage: join(paths.coordinatorRoot, "package.json"),
    gatewayPackage: join(paths.gatewayRoot, "package.json"),
  });
  const artifacts = buildArtifacts(paths, versions);

  prepareBundleDirectory(artifacts);

  if (shouldUseExistingImages(env)) {
    requireImage(artifacts.runtimeImage, runner);
    requireImage(artifacts.coordinatorImage, runner);
    requireImage(artifacts.gatewayImage, runner);
    requireImage(artifacts.postgresImage, runner);
  } else {
    buildRuntimeImage(paths, artifacts.runtimeImage, runner);
    runner("docker", ["build", "--no-cache", "-f", join(paths.coordinatorRoot, "Dockerfile"), "-t", artifacts.coordinatorImage, paths.workspaceRoot]);
    runner("docker", ["build", "--no-cache", "-f", join(paths.gatewayRoot, "Dockerfile"), "-t", artifacts.gatewayImage, paths.workspaceRoot]);
    runner("docker", ["pull", artifacts.postgresImage]);
  }

  copyBundleFiles(paths, artifacts, runner);
  replaceBundleVersionTokens({
    bundleDir: artifacts.bundleDir,
    versions,
  });

  runner("docker", ["save", "-o", join(artifacts.bundleDir, "images/runtime.tar"), artifacts.runtimeImage]);
  runner("docker", ["save", "-o", join(artifacts.bundleDir, "images/coordinator.tar"), artifacts.coordinatorImage]);
  runner("docker", ["save", "-o", join(artifacts.bundleDir, "images/gateway.tar"), artifacts.gatewayImage]);
  runner("docker", ["save", "-o", join(artifacts.bundleDir, "images/postgres.tar"), artifacts.postgresImage]);
  writeBundleArchive(paths, artifacts);
  writeChecksum(artifacts);

  console.log(`Local Edition bundle generated at ${artifacts.bundleDir}`);
  console.log(`Archive generated at ${artifacts.bundleArchive}`);
  return artifacts;
}

export function main(): number {
  try {
    buildLocalEditionBundle();
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(main());
