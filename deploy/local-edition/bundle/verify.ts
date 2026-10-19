#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { SUPPORT_RUNTIME_FILES } from "./build";

export const REQUIRED_BUNDLE_FILES = [
  ".env.example",
  "azure-cli.env.example",
  "docker-compose.yml",
  "install-datacore-local.sh",
  "start-datacore-local.sh",
  "stop-datacore-local.sh",
  "status-datacore-local.sh",
  "datacore-status.sh",
  "start-dashboard.sh",
  "stop-dashboard.sh",
  "backup-datacore-local.sh",
  "restore-datacore-local.sh",
  "uninstall-datacore-local.sh",
  "update-datacore-local.sh",
  "install-macos-login-agent.sh",
  "connect-claude-code.sh",
  "write-claude-desktop-config.sh",
  "support/claude-desktop-datacore-mcp.sh",
  "support/datacore-local-mcp-bridge.sh",
  "support/datacore-local-memory-capture.sh",
  ...SUPPORT_RUNTIME_FILES.map((path) => `support/${path}`),
  "dashboard/index.html",
  "dashboard/app.js",
  "dashboard/styles.css",
  "dashboard/tokens.css",
  "dashboard/assets/logo.svg",
  "support/launchd/start-datacore-local-login.sh",
  "USER-GUIDE.md",
  "EULA.md",
  "manifest.json",
  "images/runtime.tar",
  "images/coordinator.tar",
  "images/gateway.tar",
  "images/postgres.tar",
] as const;

export const RUNTIME_BUILD_FILES = SUPPORT_RUNTIME_FILES
  .filter((path) => path.endsWith(".js"))
  .map((path) => `support/${path}`);

export const SHELL_SYNTAX_FILES = [
  "install-datacore-local.sh",
  "start-datacore-local.sh",
  "stop-datacore-local.sh",
  "status-datacore-local.sh",
  "datacore-status.sh",
  "start-dashboard.sh",
  "stop-dashboard.sh",
  "backup-datacore-local.sh",
  "restore-datacore-local.sh",
  "uninstall-datacore-local.sh",
  "update-datacore-local.sh",
  "install-macos-login-agent.sh",
  "connect-claude-code.sh",
  "write-claude-desktop-config.sh",
  "support/claude-desktop-datacore-mcp.sh",
  "support/datacore-local-mcp-bridge.sh",
  "support/datacore-local-memory-capture.sh",
  "support/launchd/start-datacore-local-login.sh",
] as const;

export interface VerifyPaths {
  readonly scriptDir: string;
  readonly workspaceRoot: string;
  readonly outputRoot: string;
}

export function resolveVerifyPaths(scriptDir = dirname(fileURLToPath(import.meta.url))): VerifyPaths {
  const workspaceRoot = resolve(scriptDir, "../../..");
  return {
    scriptDir,
    workspaceRoot,
    outputRoot: join(workspaceRoot, "dist/local-edition"),
  };
}

export function findLatestBundle(outputRoot: string): string | null {
  if (!existsSync(outputRoot)) return null;
  const directories = readdirSync(outputRoot)
    .map((name) => join(outputRoot, name))
    .filter((path) => {
      try {
        return statSync(path).isDirectory();
      } catch {
        return false;
      }
    })
    .sort();
  return directories.at(-1) ?? null;
}

export function parseBundleDirArg(argv: readonly string[], paths: VerifyPaths): string {
  if (argv.length > 1) throw new Error("usage");
  if (argv.length === 1) return argv[0];
  const latestBundle = findLatestBundle(paths.outputRoot);
  if (!latestBundle) throw new Error("No Local Edition bundle directory found. Build one first.");
  return latestBundle;
}

export function validateManifestPayload(payload: unknown): void {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("manifest must be an object");
  }
  const manifest = payload as Record<string, unknown>;
  if (!manifest.product) throw new Error("manifest missing product");
  if (!manifest.version) throw new Error("manifest missing version");

  const components = manifest.components as Record<string, unknown> | undefined;
  const images = manifest.images as Record<string, unknown> | undefined;
  for (const key of ["runtime", "coordinator", "gateway"]) {
    if (!components?.[key]) throw new Error(`manifest missing components.${key}`);
    if (!images?.[key]) throw new Error(`manifest missing images.${key}`);
  }
  if (!images?.postgres) throw new Error("manifest missing images.postgres");
}

function requireCommand(command: string): void {
  const result = spawnSync("sh", ["-lc", "command -v \"$1\" >/dev/null 2>&1", "sh", command], { stdio: "ignore" });
  if (result.status !== 0) throw new Error(`Required command not found: ${command}`);
}

function requireBundleDirectory(bundleDir: string): void {
  if (!existsSync(bundleDir) || !statSync(bundleDir).isDirectory()) {
    throw new Error(`Bundle directory not found: ${bundleDir}`);
  }
}

function requireBundleFiles(bundleDir: string): void {
  for (const relativePath of REQUIRED_BUNDLE_FILES) {
    if (!existsSync(join(bundleDir, relativePath)) || !statSync(join(bundleDir, relativePath)).isFile()) {
      throw new Error(`Missing required bundle file: ${relativePath}`);
    }
  }
}

function walkBundleFiles(root: string, rel = ""): string[] {
  const dir = rel ? join(root, rel) : root;
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const childRel = rel ? join(rel, entry) : entry;
    const childAbs = join(root, childRel);
    if (statSync(childAbs).isDirectory()) {
      files.push(...walkBundleFiles(root, childRel));
    } else {
      files.push(childRel);
    }
  }
  return files;
}

function requireNoReadableSource(bundleDir: string): void {
  const violations = walkBundleFiles(bundleDir)
    .filter((relativePath) =>
      relativePath.endsWith(".ts")
      || relativePath.includes("/tests/")
      || relativePath.includes("support/node_modules/@datacore/")
    )
    .sort();
  if (violations.length > 0) {
    throw new Error(`Local Edition bundle contains readable source artifacts:\n${violations.map((path) => ` - ${path}`).join("\n")}`);
  }
}

function runBunBuildChecks(bundleDir: string): void {
  const syntaxTmp = mkdtempSync(join(tmpdir(), "datacore-local-edition-syntax-"));
  try {
    for (const relativePath of RUNTIME_BUILD_FILES) {
      const result = spawnSync("bun", ["build", join(bundleDir, relativePath), "--target=bun", "--outdir", syntaxTmp], {
        stdio: ["ignore", "ignore", "inherit"],
      });
      if (result.error) throw result.error;
      if (result.status !== 0) {
        throw new Error(`bun build failed for ${relativePath}`);
      }
    }
  } finally {
    rmSync(syntaxTmp, { force: true, recursive: true });
  }
}

function runShellSyntaxChecks(bundleDir: string): void {
  for (const relativePath of SHELL_SYNTAX_FILES) {
    const result = spawnSync("bash", ["-n", join(bundleDir, relativePath)], { stdio: "inherit" });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw new Error(`bash syntax check failed for ${relativePath}`);
    }
  }
}

function validateManifestFile(bundleDir: string): void {
  validateManifestPayload(JSON.parse(readFileSync(join(bundleDir, "manifest.json"), "utf8")));
}

export function verifyLocalEditionBundle(bundleDir: string): void {
  requireBundleDirectory(bundleDir);
  requireCommand("bun");
  requireBundleFiles(bundleDir);
  requireNoReadableSource(bundleDir);
  runBunBuildChecks(bundleDir);
  runShellSyntaxChecks(bundleDir);
  validateManifestFile(bundleDir);
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  try {
    const paths = resolveVerifyPaths();
    const bundleDir = parseBundleDirArg(argv, paths);
    verifyLocalEditionBundle(bundleDir);
    console.log(`Local Edition bundle verification: ok (${bundleDir})`);
    return 0;
  } catch (error) {
    if (error instanceof Error && error.message === "usage") {
      console.error("Usage: verify.ts [bundle-dir]");
    } else {
      console.error(errorMessage(error));
    }
    return 1;
  }
}

if (import.meta.main) process.exit(main());
