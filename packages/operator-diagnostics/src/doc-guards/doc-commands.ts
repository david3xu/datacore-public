#!/usr/bin/env bun
import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { isJsonObject } from "@datacore/runtime-contracts/json";
import { readJsonObject } from "../json.ts";
import { scanMarkdownFiles } from "./authority-files.ts";

const bunRunPattern = /bun\s+run\s+([A-Za-z0-9:._-]+)/g;
const shellScriptPattern = /(?:bash|sh)\s+(scripts\/[A-Za-z0-9._/-]+\.(?:sh|py|mjs|js|ts))/g;
const bareScriptPattern = /(?<![A-Za-z0-9_./-])(scripts\/[A-Za-z0-9._/-]+\.(?:sh|py|mjs|js|ts))/g;
const inlineCodePattern = /`([^`\n]+)`/g;

export function knownBunScripts(root: string): Set<string> {
  const scripts = new Set<string>();
  const packagePaths = [join(root, "package.json")];
  for (const pattern of ["clients/*/package.json", "services/*/package.json", "packages/*/package.json"]) {
    for (const rel of new Bun.Glob(pattern).scanSync({ cwd: root })) packagePaths.push(join(root, rel));
  }
  for (const packagePath of packagePaths) {
    if (!existsSync(packagePath)) continue;
    const payload = readJsonObject(packagePath);
    const packageScripts = payload?.scripts;
    if (!isJsonObject(packageScripts)) continue;
    for (const name of Object.keys(packageScripts)) scripts.add(name);
  }
  return scripts;
}

function activeMarkdownFiles(root: string): string[] {
  return scanMarkdownFiles(join(root, "docs"), {
    recursive: true,
    ignoredDirectoryNames: new Set(["archive"]),
  });
}

export function checkDocCommands(root = process.cwd()): string[] {
  const failures: string[] = [];
  const bunScripts = knownBunScripts(root);
  for (const markdownPath of activeMarkdownFiles(root)) {
    const relMarkdown = relative(root, markdownPath);
    const lines = readFileSync(markdownPath, "utf8").split(/\r?\n/);
    let inFence = false;
    lines.forEach((rawLine, lineIndex) => {
      if (rawLine.trim().startsWith("```")) {
        inFence = !inFence;
        return;
      }
      if (inFence) return;
      for (const spanMatch of rawLine.matchAll(inlineCodePattern)) {
        const span = spanMatch[1];
        for (const match of span.matchAll(bunRunPattern)) {
          if (!bunScripts.has(match[1])) failures.push(`${relMarkdown}:${lineIndex + 1}: bun run ${match[1]} -- not found in any package.json scripts`);
        }
        const shellMatches = [...span.matchAll(shellScriptPattern)];
        for (const match of shellMatches) {
          if (!existsSync(join(root, match[1]))) failures.push(`${relMarkdown}:${lineIndex + 1}: ${match[1]} -- file does not exist`);
        }
        if (shellMatches.length === 0) {
          for (const match of span.matchAll(bareScriptPattern)) {
            if (!existsSync(join(root, match[1]))) failures.push(`${relMarkdown}:${lineIndex + 1}: ${match[1]} -- file does not exist`);
          }
        }
      }
    });
  }
  return failures;
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const root = argv[0] ?? process.cwd();
  const failures = checkDocCommands(root);
  if (failures.length > 0) {
    console.error("Doc-command drift detected:");
    for (const failure of failures) console.error(`  ${failure}`);
    console.error(`Total: ${failures.length} broken reference(s).`);
    return 1;
  }
  console.log("Doc-command gate: ok (all referenced commands resolve).");
  return 0;
}

if (import.meta.main) process.exit(main());
