import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

import { CLI_COMMAND_TABLE, registeredCliCommands } from "../../src/platform/contracts/cli.ts";

const REPO_ROOT = join(import.meta.dir, "..", "..");

function read(relative: string): string {
  return readFileSync(join(REPO_ROOT, relative), "utf8");
}

function cliRuntimeHandlers(): Set<string> {
  const source = read("src/transport/cli/index.ts");
  const names = new Set<string>();
  for (const match of source.matchAll(/case\s+"([A-Za-z]+)":/g)) {
    names.add(match[1]);
  }
  return names;
}

describe("CLI surface parity: runtime <-> registry", () => {
  test("every CLI command in the registry dispatches to a runtime handler", () => {
    const handlers = cliRuntimeHandlers();
    const missing = CLI_COMMAND_TABLE
      .map((entry) => entry.handler)
      .filter((handler) => !handlers.has(handler))
      .sort();
    expect(missing).toEqual([]);
  });

  test("every runtime CLI handler is declared in the registry", () => {
    const handlers = cliRuntimeHandlers();
    const declared = new Set(CLI_COMMAND_TABLE.map((entry) => entry.handler));
    const orphan = [...handlers].filter((handler) => !declared.has(handler)).sort();
    expect(orphan).toEqual([]);
  });

  test("registered CLI commands are unique", () => {
    expect(registeredCliCommands().size).toBe(CLI_COMMAND_TABLE.length);
  });
});
