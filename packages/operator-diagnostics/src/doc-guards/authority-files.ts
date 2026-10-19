import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { linkPattern } from "./authority-policy";

export const IGNORED_REPOSITORY_DIRECTORIES: ReadonlySet<string> = new Set([
  ".git",
  "node_modules",
  "dist",
  ".tmp",
]);

export function readText(path: string): string {
  return readFileSync(path, "utf8");
}

export function resolveTarget(docPath: string, target: string): string | undefined {
  let clean = target.trim();
  if (!clean || clean.startsWith("http://") || clean.startsWith("https://") || clean.startsWith("mailto:") || clean.startsWith("#")) return undefined;
  clean = clean.split("#", 1)[0];
  if (!clean) return undefined;
  if (clean.startsWith("/")) return clean.split(":", 1)[0];
  return resolve(join(docPath, "..", clean));
}

export function markdownLinks(text: string): string[] {
  return [...text.matchAll(linkPattern)].map((match) => match[1]);
}

interface MarkdownFileOptions {
  readonly recursive?: boolean;
  readonly onlyFiles?: boolean;
  readonly ignoredDirectoryNames?: ReadonlySet<string>;
}

export function scanMarkdownFiles(dir: string, options: MarkdownFileOptions = {}): string[] {
  if (!existsSync(dir)) return [];
  const glob = new Bun.Glob(options.recursive ? "**/*.md" : "*.md");
  const files = glob.scanSync({ cwd: dir, onlyFiles: options.onlyFiles });
  return [...files]
    .filter((path) => !path.split(/[\\/]/).some((segment) => options.ignoredDirectoryNames?.has(segment)))
    .sort()
    .map((path) => join(dir, path));
}
