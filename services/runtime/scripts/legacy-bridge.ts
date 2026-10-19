#!/usr/bin/env bun

import { readFileSync } from "node:fs";
import { prettyJson } from "@datacore/workspace-tooling/json";

import {
  bridgeLegacyToolCall,
  LEGACY_BRIDGE_SUPPORTED_TOOLS,
  LEGACY_BRIDGE_UNSUPPORTED_TOOLS,
  type LegacyBridgeResult,
  type LegacyBridgeToolCall,
} from "../src/admin/migration/legacy-bridge.js";
import { createRuntimeContext } from "../src/app/runtime.js";
import { loadConfig } from "../src/platform/config/index.js";
import { isDatacoreError } from "../src/platform/errors/index.js";
import { parseArgs } from "./shared/args.js";

function usage(): string {
  return [
    "Usage: bun run scripts/legacy-bridge.ts [--input=<json-file>]",
    "",
    "Reads one legacy bridge call or an array of calls from --input or stdin.",
    'Each call must look like: {"tool":"save_decision","arguments":{...}}',
    "",
    "Exit codes:",
    "  0  all calls mirrored or passed through successfully",
    "  2  at least one call returned status=unsupported",
    "  1  invalid input or runtime error",
    "",
    `Supported bridge tools: ${LEGACY_BRIDGE_SUPPORTED_TOOLS.join(", ")}`,
    `Explicit legacy-primary tools: ${LEGACY_BRIDGE_UNSUPPORTED_TOOLS.join(", ")}`,
    "",
  ].join("\n");
}

function readInput(options: Map<string, string[]>): string {
  const inputValues = options.get("input") ?? [];
  const inputPath = inputValues[inputValues.length - 1];
  if (typeof inputPath === "string" && inputPath.trim()) {
    return readFileSync(inputPath, "utf8");
  }

  return readFileSync(0, "utf8");
}

function normalizeCalls(payload: unknown): LegacyBridgeToolCall[] {
  if (Array.isArray(payload)) {
    return payload as LegacyBridgeToolCall[];
  }

  return [payload as LegacyBridgeToolCall];
}

function printError(error: unknown): void {
  if (isDatacoreError(error)) {
    console.error(
      JSON.stringify(
        {
          detail: error.detail,
          error_class: error.errorClass,
          message: error.message,
          status: error.status,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (error instanceof Error) {
    console.error(
      JSON.stringify(
        {
          message: error.message,
          name: error.name,
        },
        null,
        2,
      ),
    );
    return;
  }

  console.error(prettyJson({ message: String(error) }));
}

async function main(): Promise<number> {
  const options = parseArgs(process.argv.slice(2));
  if (options.has("help")) {
    process.stdout.write(usage());
    return 0;
  }

  const raw = readInput(options).trim();
  if (!raw) {
    process.stderr.write(`${usage()}\n`);
    return 1;
  }

  const payload = JSON.parse(raw) as unknown;
  const calls = normalizeCalls(payload);
  const runtime = await createRuntimeContext(loadConfig(process.env));

  try {
    const results: LegacyBridgeResult[] = [];
    let hasUnsupported = false;

    for (const call of calls) {
      const result = await bridgeLegacyToolCall(runtime, call);
      if (result.status === "unsupported") {
        hasUnsupported = true;
      }
      results.push(result);
    }

    process.stdout.write(
      `${prettyJson(results.length === 1 ? results[0] : results)}\n`,
    );
    return hasUnsupported ? 2 : 0;
  } finally {
    await runtime.shutdown();
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    printError(error);
    process.exitCode = 1;
  });
