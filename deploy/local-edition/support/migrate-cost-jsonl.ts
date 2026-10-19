#!/usr/bin/env bun
import { readFileSync, renameSync, writeFileSync } from "node:fs";

export function migrateCostJsonlLine(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const parsed = JSON.parse(trimmed) as Record<string, unknown>;
  if (parsed.schema_version === 1) {
    return `${JSON.stringify(parsed)}\n`;
  }
  return `${JSON.stringify({ ...parsed, schema_version: 1 })}\n`;
}

export function migrateCostJsonlFile(path: string): { readonly migrated: number; readonly unchanged: number } {
  const raw = readFileSync(path, "utf8");
  const lines = raw.split("\n");
  const migratedLines: string[] = [];
  let migrated = 0;
  let unchanged = 0;
  for (const line of lines) {
    if (!line.trim()) continue;
    const parsed = JSON.parse(line) as Record<string, unknown>;
    if (parsed.schema_version === 1) {
      unchanged += 1;
      migratedLines.push(JSON.stringify(parsed));
      continue;
    }
    migrated += 1;
    migratedLines.push(JSON.stringify({ ...parsed, schema_version: 1 }));
  }
  const tmpPath = `${path}.migrate.tmp`;
  writeFileSync(tmpPath, migratedLines.length > 0 ? `${migratedLines.join("\n")}\n` : "", "utf8");
  renameSync(tmpPath, path);
  return { migrated, unchanged };
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  if (argv.length !== 1) {
    console.error("Usage: migrate-cost-jsonl.ts <path-to-jsonl>");
    return 2;
  }
  const result = migrateCostJsonlFile(argv[0]!);
  console.log(JSON.stringify({ ok: true, path: argv[0], ...result }));
  return 0;
}

if (import.meta.main) process.exit(await main());
