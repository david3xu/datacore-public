import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

export const RUNTIME_ROOT = join(import.meta.dir, "..", "..", "..");
export const REPO_ROOT = join(RUNTIME_ROOT, "..", "..");
const PACKAGES_ROOT = join(REPO_ROOT, "packages");

export function readInternalPackageNames(): readonly string[] {
  if (!existsSync(PACKAGES_ROOT)) {
    return [];
  }

  return readdirSync(PACKAGES_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}
