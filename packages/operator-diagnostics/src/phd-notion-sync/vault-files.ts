import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

import { toPosixPath } from "@datacore/workspace-tooling/paths";
import type { MarkdownFile } from "./types.ts";

export async function readMarkdownFiles(rootDir: string, vaultDir: string): Promise<MarkdownFile[]> {
  const files: MarkdownFile[] = [];
  const entries = await walk(vaultDir);
  for (const absolutePath of entries.sort()) {
    if (!absolutePath.endsWith(".md")) continue;
    const content = await fs.readFile(absolutePath, "utf8");
    const relativePath = toPosixPath(path.relative(rootDir, absolutePath));
    const vaultRelativePath = toPosixPath(path.relative(vaultDir, absolutePath));
    files.push({
      relativePath,
      content,
      hash: createHash("sha256").update(content).digest("hex"),
      title: extractTitle(content, vaultRelativePath),
      area: vaultArea(vaultRelativePath),
    });
  }
  return files;
}

async function walk(dir: string): Promise<string[]> {
  const dirents = await fs.readdir(dir, { withFileTypes: true });
  const results: string[] = [];
  for (const dirent of dirents) {
    const entryPath = path.join(dir, dirent.name);
    if (dirent.isDirectory()) {
      results.push(...(await walk(entryPath)));
    } else if (dirent.isFile()) {
      results.push(entryPath);
    }
  }
  return results;
}

function extractTitle(content: string, fallbackPath: string): string {
  const frontmatterTitle = content.match(/^---\n[\s\S]*?\ntitle:\s*(.+?)\n[\s\S]*?\n---/m)?.[1]?.trim();
  if (frontmatterTitle) return stripQuotes(frontmatterTitle);

  const heading = content.match(/^#\s+(.+)$/m)?.[1]?.trim();
  if (heading) return heading;

  return path.basename(fallbackPath, ".md");
}

function stripQuotes(value: string): string {
  return value.replace(/^["']|["']$/g, "");
}

function vaultArea(vaultRelativePath: string): string {
  const [first, second] = vaultRelativePath.split("/");
  if (!first || first === "README.md") return "root";
  if (!second) return first;
  return `${first}/${second}`;
}
