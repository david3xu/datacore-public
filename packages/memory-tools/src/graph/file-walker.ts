import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { toPosixPath } from "@datacore/workspace-tooling/paths";

const IGNORED_DIRECTORIES = new Set(["node_modules", "dist", "coverage", ".git", ".tmp"]);

export function normalizeGraphRelativePath(projectRoot: string, absolutePath: string): string {
  return toPosixPath(relative(projectRoot, absolutePath));
}

export function resolveGraphTargetPath(
  filePath: string,
  targetPath: string,
): string | undefined {
  const dirPrefix = filePath.includes("/")
    ? filePath.slice(0, filePath.lastIndexOf("/"))
    : "";
  const normalized: string[] = [];

  for (const segment of (dirPrefix + "/" + targetPath).split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      normalized.pop();
      continue;
    }
    normalized.push(segment);
  }

  return normalized.join("/") || undefined;
}

export function walkGraphFiles(root: string, extensions: readonly string[]): string[] {
  const files: string[] = [];

  function walk(dir: string): void {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }

    for (const entry of entries) {
      const path = join(dir, entry);
      let stats;
      try {
        stats = statSync(path);
      } catch {
        continue;
      }

      if (stats.isDirectory()) {
        if (!IGNORED_DIRECTORIES.has(entry)) walk(path);
        continue;
      }
      if (stats.isFile() && extensions.some((extension) => path.endsWith(extension))) {
        files.push(path);
      }
    }
  }

  walk(root);
  return files.sort();
}
