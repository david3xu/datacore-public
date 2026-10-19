import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export const REPO = join(import.meta.dir, "../..");

export function read(relative: string): string {
  return readFileSync(join(REPO, relative), "utf8");
}

export function listDir(relative: string): string[] {
  return readdirSync(join(REPO, relative));
}

export function exists(relative: string): boolean {
  try {
    statSync(join(REPO, relative));
    return true;
  } catch {
    return false;
  }
}

export function listFilesRecursively(relative: string): string[] {
  const files: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of listDir(directory)) {
      const path = join(directory, entry);
      if (statSync(join(REPO, path)).isDirectory()) walk(path);
      else files.push(path);
    }
  };
  walk(relative);
  return files;
}

export function header(label: string): void {
  console.log(label);
  console.log("─".repeat(label.length));
}

export function section(label: string): void {
  console.log();
  console.log(`  ${label}`);
}

export function bullet(text: string): void {
  console.log(`    ${text}`);
}
