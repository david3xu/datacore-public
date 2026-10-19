#!/usr/bin/env bun
import { readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { IGNORED_REPOSITORY_DIRECTORIES } from "./authority-files.ts";

const allowedPythonFiles = new Set<string>();

function listPythonFiles(root: string): string[] {
  const files: string[] = [];

  function visit(directory: string): void {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (IGNORED_REPOSITORY_DIRECTORIES.has(entry.name)) continue;
        visit(join(directory, entry.name));
        continue;
      }
      if (entry.isFile() && entry.name.endsWith(".py")) {
        files.push(relative(root, join(directory, entry.name)));
      }
    }
  }

  visit(root);
  return files.sort();
}

export function checkLanguagePolicy(root = process.cwd()): string[] {
  const resolvedRoot = resolve(root);
  const foundPythonFiles = new Set(listPythonFiles(resolvedRoot));
  const unexpected = [...foundPythonFiles].filter((path) => !allowedPythonFiles.has(path));
  const missingAllowed = [...allowedPythonFiles].filter((path) => !foundPythonFiles.has(path));
  const failures: string[] = [];

  if (unexpected.length > 0) {
    failures.push(
      "Python is not allowed for new maintained product logic.",
      "",
      "ADR 0014 accepts TypeScript-on-Bun plus thin Bash. Existing Python files",
      "are migration exceptions only. Move new product logic to TypeScript, or",
      "write a superseding ADR that grants a new exception.",
      "",
      "Unexpected Python files:",
      ...unexpected,
    );
  }

  if (missingAllowed.length > 0) {
    if (failures.length > 0) failures.push("");
    failures.push(
      "The Python migration exception list contains files that no longer exist.",
      "Remove retired entries from packages/operator-diagnostics/src/doc-guards/language-policy.ts.",
      "",
      "Missing exception files:",
      ...missingAllowed,
    );
  }

  return failures;
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const root = argv[0] ?? process.cwd();
  const failures = checkLanguagePolicy(root);
  if (failures.length > 0) {
    for (const failure of failures) console.error(failure);
    return 1;
  }
  console.log("Language policy guard: ok (no maintained Python files).");
  return 0;
}

if (import.meta.main) process.exit(main());
