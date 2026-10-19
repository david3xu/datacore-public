import { readJsonObject } from "./json";
import type { ComponentPackagePaths, ComponentVersions } from "./types";

export function readPackageVersion(packagePath: string): string {
  const payload = readJsonObject(packagePath);
  const version = payload.version;
  if (typeof version !== "string" || version.length === 0) {
    throw new Error(`Missing package version in ${packagePath}`);
  }
  return version;
}

/**
 * Read versions from the three service package.json files AND assert
 * they all match. Components ship together in a single bundle named
 * `datacore-local-edition-${versions.runtime}`, and the bundle's
 * .env.example interpolates each version into the matching image
 * tag (`datacore-local-coordinator:${versions.coordinator}` etc).
 *
 * Bug #13 (closed in 0.1.38): runtime was bumped per-release while
 * coordinator and gateway stayed at 0.0.0, so .env.example shipped
 * `datacore-local-coordinator:0.0.0` even though `:0.1.37` was the
 * intended tag. The pre-flight check that catches
 * `__PLACEHOLDER__`-style stale markers does NOT catch stale-but-
 * valid versions like `:0.0.0`. The right fix is at the source: read
 * all three versions and fail loudly if they disagree, so the next
 * forgotten bump trips a test instead of silently shipping mismatched
 * image tags.
 */
export function readComponentVersions(paths: ComponentPackagePaths): ComponentVersions {
  const versions = {
    runtime: readPackageVersion(paths.runtimePackage),
    coordinator: readPackageVersion(paths.coordinatorPackage),
    gateway: readPackageVersion(paths.gatewayPackage),
  };
  assertVersionsConsistent(versions);
  return versions;
}

/**
 * Throws if runtime, coordinator, and gateway are not all the same
 * string. The error message names each disagreeing component so
 * callers can quickly identify which package.json needs bumping.
 *
 * Exported for direct testing — `readComponentVersions` already
 * invokes it as part of the normal read path.
 */
export function assertVersionsConsistent(versions: ComponentVersions): void {
  const { runtime, coordinator, gateway } = versions;
  if (runtime === coordinator && runtime === gateway) return;
  const lines = [
    "Component package versions disagree. All three services must ship at the same version because the Local Edition bundle is a single unified release.",
    `  services/runtime/package.json     version=${runtime}`,
    `  services/coordinator/package.json version=${coordinator}`,
    `  services/gateway/package.json     version=${gateway}`,
    "",
    "To fix: bump the lagging package.json files to match the leader, then re-run bun run check + bun run generate:contracts.",
  ];
  throw new Error(lines.join("\n"));
}

export function shellVersionLine(versions: ComponentVersions): string {
  return [versions.runtime, versions.coordinator, versions.gateway].join(" ");
}
