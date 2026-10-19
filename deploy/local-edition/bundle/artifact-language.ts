#!/usr/bin/env bun
import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

export interface ArtifactLanguageViolation {
  readonly path: string;
  readonly kind: "file" | "archive-entry";
}

function isForbiddenSourcePath(path: string): boolean {
  return path.endsWith(".py")
    || path.endsWith(".ts")
    || path.includes("/__pycache__/")
    || /\.pyc$/.test(path)
    || path.includes("support/node_modules/@datacore/");
}

function walkFiles(root: string, rel = ""): string[] {
  const dir = rel ? join(root, rel) : root;
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const childRel = rel ? join(rel, entry) : entry;
    const abs = join(root, childRel);
    if (statSync(abs).isDirectory()) {
      out.push(...walkFiles(root, childRel));
      continue;
    }
    out.push(childRel);
  }
  return out;
}

function archiveEntries(path: string): readonly string[] {
  const result = Bun.spawnSync(["tar", "-tzf", path], { stdout: "pipe", stderr: "pipe" });
  if (!result.success) {
    const detail = result.stderr.toString().trim();
    throw new Error(`Failed to inspect archive ${path}: ${detail || `exit ${result.exitCode}`}`);
  }
  return result.stdout.toString().split(/\r?\n/).filter(Boolean);
}

export function findLocalEditionForbiddenSourceArtifacts(root: string): ArtifactLanguageViolation[] {
  if (!existsSync(root)) return [];
  const violations: ArtifactLanguageViolation[] = [];
  for (const rel of walkFiles(root)) {
    const abs = join(root, rel);
    if (rel.endsWith(".tar.gz")) {
      for (const entry of archiveEntries(abs)) {
        if (isForbiddenSourcePath(entry)) violations.push({ kind: "archive-entry", path: `${rel}!${entry}` });
      }
      continue;
    }
    if (isForbiddenSourcePath(rel)) violations.push({ kind: "file", path: rel });
  }
  return violations.sort((left, right) => left.path.localeCompare(right.path));
}

function parseArgs(argv: readonly string[]): Record<string, string> {
  const values: Record<string, string> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!key.startsWith("--") || value === undefined) throw new Error(`Unexpected argument: ${key}`);
    values[key.slice(2)] = value;
    index += 1;
  }
  return values;
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  try {
    const values = parseArgs(argv);
    const root = values.root ?? "dist/local-edition";
    const violations = findLocalEditionForbiddenSourceArtifacts(root);
    if (violations.length > 0) {
      console.error("Local Edition artifacts must not contain readable source files.");
      console.error(`Scanned: ${relative(process.cwd(), root) || root}`);
      for (const violation of violations) console.error(` - ${violation.path}`);
      return 1;
    }
    console.log("Local Edition artifact language guard: ok (no forbidden source artifacts).");
    return 0;
  } catch (error) {
    console.error(errorMessage(error));
    return 1;
  }
}

if (import.meta.main) process.exit(await main());
