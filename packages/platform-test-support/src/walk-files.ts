import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

interface WalkFilesOptions {
  readonly include?: (absolutePath: string) => boolean;
  readonly skipDir?: (name: string, absolutePath: string) => boolean;
  readonly skipPath?: (absolutePath: string) => boolean;
  readonly includeRootFile?: boolean;
  readonly throwOnError?: boolean;
}

export function walkFiles(root: string, options: WalkFilesOptions = {}): string[] {
  const include = options.include ?? (() => true);
  const skipDir = options.skipDir ?? ((name) => name.startsWith("."));
  const files: string[] = [];

  function walk(path: string, root = false): void {
    if (options.skipPath?.(path)) return;

    let stats;
    try {
      stats = statSync(path);
    } catch (error) {
      if (options.throwOnError) throw error;
      return;
    }

    if (stats.isFile()) {
      if ((!root || options.includeRootFile) && include(path)) files.push(path);
      return;
    }
    if (!stats.isDirectory()) return;

    let entries: string[];
    try {
      entries = readdirSync(path);
    } catch (error) {
      if (options.throwOnError) throw error;
      return;
    }

    for (const entry of entries) {
      const abs = join(path, entry);
      let entryStats;
      try {
        entryStats = statSync(abs);
      } catch (error) {
        if (options.throwOnError) throw error;
        continue;
      }

      if (entryStats.isDirectory()) {
        if (!skipDir(entry, abs)) walk(abs);
        continue;
      }

      if (entryStats.isFile() && include(abs)) files.push(abs);
    }
  }

  walk(root, true);
  return files;
}
