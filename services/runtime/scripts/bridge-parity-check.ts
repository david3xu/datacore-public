#!/usr/bin/env bun

import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { prettyJson } from "@datacore/workspace-tooling/json";
import { compareBridgeParity } from "../src/admin/migration/bridge-parity.js";
import { parseArgs, requiredMulti, requiredSingle } from "./shared/args.ts";

function usage(): string {
  return [
    "Usage: bun run bridge:parity -- --import-project=<name> --legacy=<path> [--legacy=<path> ...] --runtime=<path> [--runtime=<path> ...]",
    "",
    "Compare normalized legacy-primary snapshots with runtime snapshots on the supported migrated surface.",
    "Legacy inputs accept Bronze .jsonl files or JSON snapshots supported by bun run import:legacy.",
    "Runtime inputs accept datacore export-events JSON ({ events: [...] }) or JSON arrays of event rows.",
    "",
  ].join("\n");
}


function main(): number {
  const options = parseArgs(process.argv.slice(2));
  if (options.has("help")) {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }

  const report = compareBridgeParity({
    importProject: requiredSingle(options, "import-project"),
    legacyInputPaths: requiredMulti(options, "legacy"),
    runtimeInputPaths: requiredMulti(options, "runtime"),
  });

  process.stdout.write(`${prettyJson(report)}\n`);
  return report.status === "ok" ? 0 : 2;
}

try {
  process.exitCode = main();
} catch (error) {
  const message = errorMessage(error);
  process.stderr.write(`${message}\n${usage()}\n`);
  process.exitCode = 1;
}
