#!/usr/bin/env bun

import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { prettyJson } from "@datacore/workspace-tooling/json";
import {
  assessCutoverReadiness,
  readMcpConfigFile,
  readRequiredToolList,
} from "../src/admin/migration/cutover-readiness.js";
import { optionalSingle, parseArgs, requiredSingle } from "./shared/args.ts";

function usage(): string {
  return [
    "Usage: bun run cutover:readiness -- --config=<mcp-config.json> [--required-tools=<tools.json>] [--tool=<name> ...] [--server=datacore] [--expected-url=<runtime-mcp-url>]",
    "",
    "Audit whether an agent can be switched to runtime-primary MCP without depending on bridge-only aliases or legacy-primary tools.",
    "Required tools may come from a JSON array, { required_tools: [...] }, { tools: [...] }, and/or repeated --tool flags.",
    "",
  ].join("\n");
}


function collectRequiredTools(options: Map<string, string[]>): string[] {
  const inlineTools = (options.get("tool") ?? [])
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  const filePath = optionalSingle(options, "required-tools");
  const fileTools = filePath ? readRequiredToolList(filePath) : [];
  return [...inlineTools, ...fileTools];
}

function main(): number {
  const options = parseArgs(process.argv.slice(2));
  if (options.has("help")) {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }

  const report = assessCutoverReadiness({
    config: readMcpConfigFile(requiredSingle(options, "config")),
    expectedUrl: optionalSingle(options, "expected-url"),
    requiredTools: collectRequiredTools(options),
    serverName: optionalSingle(options, "server"),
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
