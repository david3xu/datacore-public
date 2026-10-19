#!/usr/bin/env bun

import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";

import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { prettyJson } from "@datacore/workspace-tooling/json";
import {
  summarizeBridgeSoakReports,
  type BridgeParitySnapshotReport,
  type BridgeSoakReportInput,
} from "../src/admin/migration/bridge-soak-report.js";
import { parseArgs } from "./shared/args.js";

function usage(): string {
  return [
    "Usage: bun run bridge:soak-report -- --input=<parity-report.json|directory> [--input=<...> ...]",
    "",
    "Summarize one or more JSON outputs from bun run bridge:parity.",
    "Directories are scanned for *.json files.",
    "",
  ].join("\n");
}

function collectReportFiles(inputPaths: readonly string[]): string[] {
  const files = new Set<string>();

  for (const inputPath of inputPaths) {
    const resolved = resolve(inputPath);
    const stats = statSync(resolved);
    if (stats.isDirectory()) {
      for (const entry of readdirSync(resolved)) {
        const full = join(resolved, entry);
        if (!statSync(full).isFile()) {
          continue;
        }
        if (extname(full).toLowerCase() === ".json") {
          files.add(full);
        }
      }
      continue;
    }
    files.add(resolved);
  }

  return [...files].sort((left, right) => left.localeCompare(right));
}

function readInputs(files: readonly string[]): BridgeSoakReportInput[] {
  return files.map((file) => ({
    file,
    report: JSON.parse(readFileSync(file, "utf8")) as BridgeParitySnapshotReport,
  }));
}

function requiredInputs(options: Map<string, string[]>): string[] {
  const values = options.get("input")?.map((value) => value.trim()).filter((value) => value.length > 0);
  if (!values || values.length === 0) {
    throw new Error("--input is required.");
  }
  return values;
}

function main(): number {
  const options = parseArgs(process.argv.slice(2));
  if (options.has("help")) {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }

  const files = collectReportFiles(requiredInputs(options));
  const summary = summarizeBridgeSoakReports(readInputs(files));
  process.stdout.write(`${prettyJson(summary)}\n`);
  return summary.status === "ok" ? 0 : 2;
}

try {
  process.exitCode = main();
} catch (error) {
  const message = errorMessage(error);
  process.stderr.write(`${message}\n${usage()}\n`);
  process.exitCode = 1;
}
