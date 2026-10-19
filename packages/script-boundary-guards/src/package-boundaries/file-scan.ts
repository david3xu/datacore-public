import { existsSync, readFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { walkFiles } from "@datacore/platform-test-support";

const scannedSourceExtensions = [
  ".cjs",
  ".js",
  ".mjs",
  ".sh",
  ".ts",
  ".tsx",
] as const;

const skippedDirectoryNames = new Set([
  ".git",
  ".tmp",
  ".tmp-platform-proof",
  ".tmp-proof",
  "coverage",
  "dist",
  "node_modules",
  "tests",
]);

interface WalkOptions {
  readonly includeFile: (path: string) => boolean;
  readonly skipDirectory: (name: string) => boolean;
  readonly skipPath?: (path: string) => boolean;
}

function walkFromRoot(rootDir: string, path: string, options: WalkOptions): string[] {
  if (options.skipPath?.(path)) return [];

  const fullPath = join(rootDir, path);
  if (!existsSync(fullPath)) return [];
  return walkFiles(fullPath, {
    includeRootFile: true,
    throwOnError: true,
    include: (absolutePath) => options.includeFile(relative(rootDir, absolutePath)),
    skipDir: () => false,
    skipPath: (absolutePath) => {
      const relativePath = relative(rootDir, absolutePath);
      return options.skipPath?.(relativePath) === true
        || (absolutePath !== fullPath && options.skipDirectory(basename(absolutePath)));
    },
  }).map((absolutePath) => relative(rootDir, absolutePath));
}

export function readFromRoot(rootDir: string, path: string): string {
  return readFileSync(join(rootDir, path), "utf8");
}

function shouldScanSourceFile(path: string): boolean {
  return scannedSourceExtensions.some((extension) => path.endsWith(extension));
}

function shouldScanMarkdownFile(path: string): boolean {
  return path.endsWith(".md");
}

export function walkSourceFilesFromRoot(rootDir: string, path: string, sharedSourcePath: string): string[] {
  return walkFromRoot(rootDir, path, {
    includeFile: shouldScanSourceFile,
    skipDirectory: (name) => skippedDirectoryNames.has(name),
    skipPath: (candidate) => candidate === sharedSourcePath || candidate.startsWith(`${sharedSourcePath}/`),
  });
}

export function walkMarkdownFilesFromRoot(rootDir: string, path: string): string[] {
  return walkFromRoot(rootDir, path, {
    includeFile: shouldScanMarkdownFile,
    skipDirectory: (name) => skippedDirectoryNames.has(name),
  });
}

export function walkFilesFromRoot(rootDir: string, path: string): string[] {
  return walkFromRoot(rootDir, path, {
    includeFile: () => true,
    skipDirectory: (name) => name === ".git" || name === "node_modules",
  });
}

export function isUnderAny(path: string, roots: readonly string[]): boolean {
  return roots.some((root) => path === root || path.startsWith(`${root}/`));
}
