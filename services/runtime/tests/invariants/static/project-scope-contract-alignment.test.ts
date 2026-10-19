/**
 * Invariant: MCP tools whose handlers require an explicit project scope
 * (resolveProjectScope / no default project — ADR 0019) must declare
 * `project` as REQUIRED in their tool contract's input_schema.
 *
 * Why: when the default project was removed, the runtime began rejecting
 * project-less calls (src/features/shared/query.ts resolveProjectScope
 * throws a 422 ConfigurationError), but the MCP tool contracts still
 * advertised `project` as optional. An LLM agent reading the contract
 * omitted project and hit a runtime 422 at cold start — the universal
 * ~/Developer/AGENTS.md §1 startup routine calls get_tasks / get_questions.
 * This invariant keeps the contract honest about the runtime requirement so
 * the two cannot drift apart again. Pass "*" to scope across all projects
 * (resolveProjectScope maps "*" to all projects).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

const RUNTIME_ROOT = join(import.meta.dir, "..", "..", "..");

interface ToolContract {
  readonly input_schema?: {
    readonly required?: readonly string[];
    readonly properties?: Record<string, unknown>;
  };
}

function readContract(name: string): ToolContract {
  return JSON.parse(
    readFileSync(join(RUNTIME_ROOT, "contracts", "mcp", name), "utf8"),
  ) as ToolContract;
}

// Project-scoped read tools invoked by the universal cold-start routine.
// Their handlers call resolveProjectScope, so their contracts must require
// project rather than advertising it as optional.
const PROJECT_REQUIRED_TOOL_CONTRACTS = [
  "get_tasks.json",
  "get_questions.json",
] as const;

describe("invariant: project-scoped tool contracts require project", () => {
  for (const contractFile of PROJECT_REQUIRED_TOOL_CONTRACTS) {
    test(`${contractFile} declares project in input_schema.required`, () => {
      const contract = readContract(contractFile);
      const required = contract.input_schema?.required ?? [];
      expect(required).toContain("project");
      expect(contract.input_schema?.properties ?? {}).toHaveProperty("project");
    });
  }
});
