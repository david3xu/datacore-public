import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import { join } from "node:path";

export interface GeneratedFile {
  readonly absolutePath: string;
  readonly content: string;
}

/** Lists files for generated-output reconciliation; a missing output is empty. */
export function listFilesRecursive(dir: string, rel = ""): string[] {
  const root = rel ? join(dir, rel) : dir;
  if (!existsSync(root)) {
    return [];
  }

  const out: string[] = [];
  for (const entry of readdirSync(root).sort()) {
    const childRel = rel ? join(rel, entry) : entry;
    const abs = join(dir, childRel);
    if (statSync(abs).isDirectory()) {
      out.push(...listFilesRecursive(dir, childRel));
    } else {
      out.push(childRel);
    }
  }
  return out;
}

/** Loads the authoritative Runtime schemas for package-copy generation. */
export function loadRuntimeEventSchemaFiles(
  sourceDir: string,
  packageDir: string,
): GeneratedFile[] {
  if (!existsSync(sourceDir)) {
    throw new Error(`Runtime event schema source directory is missing: ${sourceDir}`);
  }

  const schemaPaths = listFilesRecursive(sourceDir).filter((path) => path.endsWith(".json"));
  if (schemaPaths.length === 0) {
    throw new Error(`Runtime event schema source directory contains no JSON schemas: ${sourceDir}`);
  }

  return schemaPaths.map((relativePath) => ({
    absolutePath: join(packageDir, relativePath),
    content: readFileSync(join(sourceDir, relativePath), "utf8"),
  }));
}
