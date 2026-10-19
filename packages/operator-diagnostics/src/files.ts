import { existsSync, lstatSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

export interface WalkFilesOptions {
  followSymlinks?: boolean;
  skipPrefixes?: readonly (readonly string[])[];
}

export function resetDirectory(path: string): void {
  rmSync(path, { force: true, recursive: true });
  mkdirSync(path, { recursive: true });
}

export function pathParts(path: string): string[] {
  return path.split(/[\\/]+/).filter(Boolean);
}

export function stripLeadingDotSlash(path: string): string {
  return path.replace(/^\.\//u, "");
}

function isUnderPrefix(path: string, prefix: readonly string[]): boolean {
  const parts = pathParts(path);
  return prefix.every((part, index) => parts[index] === part);
}

export function walkFiles(root: string, options: WalkFilesOptions = {}): string[] {
  if (!existsSync(root)) return [];

  const files: string[] = [];
  const visit = (path: string): void => {
    const normalized = stripLeadingDotSlash(path);
    if (options.skipPrefixes?.some((prefix) => isUnderPrefix(normalized, prefix))) return;

    const stat = options.followSymlinks === false ? lstatSync(path) : statSync(path);
    if (options.followSymlinks === false && stat.isSymbolicLink()) {
      files.push(path);
      return;
    }
    if (stat.isDirectory()) {
      for (const name of readdirSync(path)) visit(join(path, name));
      return;
    }
    if (stat.isFile()) files.push(path);
  };

  visit(root);
  return files;
}
