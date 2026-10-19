#!/usr/bin/env bun

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { prettyJson } from "@datacore/workspace-tooling/json";
import { createRuntimeContext } from "../src/app/runtime.js";
import { loadConfig } from "../src/platform/config/index.js";
import {
  importLegacySnapshot,
  type LegacyImportQuarantineEntry,
} from "../src/admin/migration/legacy-import.js";

function parseInputs(argv: readonly string[]): {
  readonly importProject: string;
  readonly inputPaths: string[];
  readonly quarantineOutput?: string;
} {
  let importProject: string | undefined;
  const inputPaths: string[] = [];
  let quarantineOutput: string | undefined;

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token) {
      continue;
    }

    if (token === "--input") {
      const next = argv[index + 1];
      if (!next) {
        throw new Error('"--input" requires a path.');
      }
      inputPaths.push(next);
      index += 1;
      continue;
    }

    if (token.startsWith("--input=")) {
      inputPaths.push(token.slice("--input=".length));
      continue;
    }

    if (token === "--import-project") {
      const next = argv[index + 1];
      if (!next) {
        throw new Error('"--import-project" requires a project.');
      }
      importProject = next;
      index += 1;
      continue;
    }

    if (token.startsWith("--import-project=")) {
      importProject = token.slice("--import-project=".length);
      continue;
    }

    if (token === "--quarantine-output") {
      const next = argv[index + 1];
      if (!next) {
        throw new Error('"--quarantine-output" requires a path.');
      }
      quarantineOutput = next;
      index += 1;
      continue;
    }

    if (token.startsWith("--quarantine-output=")) {
      quarantineOutput = token.slice("--quarantine-output=".length);
      continue;
    }

    throw new Error(`Unknown argument "${token}".`);
  }

  if (inputPaths.length === 0) {
    throw new Error('At least one "--input" path is required.');
  }
  if (!importProject?.trim()) {
    throw new Error('"--import-project" is required.');
  }

  return {
    importProject: importProject.trim(),
    inputPaths,
    quarantineOutput,
  };
}

function writeQuarantineFile(
  outputPath: string,
  quarantined: readonly LegacyImportQuarantineEntry[],
): string {
  const resolved = resolve(outputPath);
  const lines = quarantined.map((entry) => JSON.stringify(entry));
  writeFileSync(resolved, `${lines.join("\n")}${lines.length > 0 ? "\n" : ""}`, "utf8");
  return resolved;
}

async function main(): Promise<void> {
  const args = parseInputs(process.argv.slice(2));
  const config = loadConfig(process.env);
  const runtime = await createRuntimeContext(config);

  try {
    const report = await importLegacySnapshot({
      eventStore: runtime.eventStore,
      importProject: args.importProject,
      inputPaths: args.inputPaths,
    });

    const quarantineOutput = args.quarantineOutput
      ? writeQuarantineFile(args.quarantineOutput, report.quarantined)
      : undefined;

    process.stdout.write(
      `${JSON.stringify(
        {
          ...report,
          quarantine_output: quarantineOutput,
          status: "ok",
        },
        null,
        2,
      )}\n`,
    );
  } finally {
    await runtime.shutdown();
  }
}

main().catch((error) => {
  const message = errorMessage(error);
  process.stderr.write(`${prettyJson({ error: { message } })}\n`);
  process.exit(1);
});
