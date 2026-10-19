#!/usr/bin/env bun
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "../shared/cli.ts";

export function readFirstManifestField(manifestPath: string, field: string): string {
  const payload = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error(`Manifest must be a JSON object: ${manifestPath}`);
  const rows = (payload as Record<string, unknown>).rows;
  if (!Array.isArray(rows) || rows.length === 0) throw new Error(`Manifest has no rows: ${manifestPath}`);
  const first = rows[0];
  if (!first || typeof first !== "object" || Array.isArray(first)) throw new Error(`Manifest first row must be an object: ${manifestPath}`);
  const value = (first as Record<string, unknown>)[field];
  if (typeof value !== "string" || value.length === 0) throw new Error(`Manifest field is missing or empty: ${field}`);
  return value;
}

export function updateEnvContent(content: string, replacements: Record<string, string | undefined>): string {
  const activeReplacements = Object.fromEntries(Object.entries(replacements).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].length > 0));
  const seen = new Set<string>();
  const lines = content.split(/\r?\n/);
  if (lines.length > 0 && lines.at(-1) === "") lines.pop();
  const updated = lines.map((line) => {
    for (const [key, value] of Object.entries(activeReplacements)) {
      if (line.startsWith(`${key}=`)) {
        seen.add(key);
        return `${key}=${value}`;
      }
    }
    return line;
  });
  for (const [key, value] of Object.entries(activeReplacements)) {
    if (!seen.has(key)) updated.push(`${key}=${value}`);
  }
  return `${updated.join("\n")}\n`;
}

export function updateEnvFile(path: string, replacements: Record<string, string | undefined>): void {
  writeFileSync(path, updateEnvContent(readFileSync(path, "utf8"), replacements), "utf8");
}


export function main(argv: readonly string[] = process.argv.slice(2)): number {
  const [command, ...rest] = argv;
  try {
    const values = parseArgs(rest);
    if (command === "read-manifest-field") {
      console.log(readFirstManifestField(values["--manifest"], values["--field"]));
      return 0;
    }
    if (command === "update-full-platform-env") {
      updateEnvFile(values["--env"], {
        DATACORE_RUNTIME_IMAGE: values["--runtime-image"],
        DATACORE_COORDINATOR_BUILD_CONTEXT: values["--coordinator-build-context"],
        DATACORE_GATEWAY_BUILD_CONTEXT: values["--gateway-build-context"],
      });
      return 0;
    }
    console.error("Usage: env.ts <read-manifest-field|update-full-platform-env> [options]");
    return 2;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

if (import.meta.main) process.exit(main());
