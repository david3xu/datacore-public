import { join } from "node:path";

import { bullet, exists, header, listDir, read, section } from "./shared.js";

function listIssueFiles(): string[] {
  const root = "docs/archive/reviews/issues";
  if (!exists(root)) return [];
  return listDir(root)
    .filter((f) => f.endsWith(".md"))
    .map((f) => join(root, f));
}

function readIssue(id: string): { file: string; body: string } | null {
  for (const file of listIssueFiles()) {
    const text = read(file);
    const pattern = new RegExp(
      `### ${id} — .*?(?=\\n### [A-Z]\\d|\\n## |$)`,
      "s",
    );
    const m = text.match(pattern);
    if (m) return { file, body: m[0].trimEnd() };
  }
  return null;
}

function findGuardingTests(id: string): string[] {
  const results: string[] = [];
  const roots = ["tests/invariants/static", "tests/invariants/runtime"];
  for (const dir of roots) {
    if (!exists(dir)) continue;
    for (const entry of listDir(dir)) {
      if (!entry.endsWith(".test.ts")) continue;
      const rel = join(dir, entry);
      const source = read(rel);
      if (new RegExp(`\\b${id}\\b`).test(source)) {
        results.push(rel);
      }
    }
  }
  return results;
}

export function cmdIssue(id: string | undefined): number {
  if (!id) {
    console.error("usage: bun run audit issue <ID>   (e.g. H2, M3, L5)");
    return 2;
  }
  const issue = readIssue(id);
  if (!issue) {
    console.error(`No issue ${id} found under docs/archive/reviews/issues/.`);
    return 1;
  }

  header(`Issue ${id}`);
  console.log();
  console.log(`  source: ${issue.file}`);
  console.log();
  for (const line of issue.body.split("\n")) {
    console.log(`  ${line}`);
  }

  const guards = findGuardingTests(id);
  section(`guarded by (${guards.length})`);
  if (guards.length === 0) bullet("(no invariant test references this ID)");
  else for (const g of guards) bullet(g);

  console.log();
  return 0;
}
