import { spawnSync } from "node:child_process";
import { findFrontDoorCredentialRoleSpec } from "@datacore/operator-diagnostics/basic-local-entry";
import {
  EXIT_HAS_UNRESOLVABLE_BLOCKER,
  EXIT_OK,
} from "../../deploy/local-edition/support/status/contracts.ts";
import { asArray, asObject } from "../shared/mcp.ts";
import type { CliTaskRow, ProofOptions } from "./types";

const CLI_ACCEPTABLE_EXIT_CODES = new Set<number>([
  EXIT_OK,
  EXIT_HAS_UNRESOLVABLE_BLOCKER,
]);

function extractRuntimePort(url: string): string {
  const parsed = new URL(url);
  if (!parsed.port) {
    throw new Error(`runtime URL ${url} has no port`);
  }
  return parsed.port;
}

export function runCliJson(options: ProofOptions): { readonly tasks: readonly CliTaskRow[] } {
  // The spawned datacore-status script reads the desktop-role token from a
  // specific env-var name; sourcing the name from the role registry keeps
  // this file free of token-env-var literals while preserving the contract
  // with the status script.
  const desktopSpec = findFrontDoorCredentialRoleSpec("desktop");
  const env = {
    ...process.env,
    [desktopSpec.tokenEnvVar]: options.token,
    DATACORE_HOME: options.datacoreHome,
    DATACORE_STATUS_PROJECT: options.project,
    DATACORE_HTTP_PORT: extractRuntimePort(options.runtimeUrl),
  };
  const result = spawnSync(
    options.bunPath,
    [options.statusScriptPath, "--json", "--project", options.project],
    { encoding: "utf8", env },
  );
  if (result.error) throw new Error(`CLI spawn failed: ${result.error.message}`);
  const exitCode = result.status ?? -1;
  if (!CLI_ACCEPTABLE_EXIT_CODES.has(exitCode)) {
    throw new Error(
      `CLI exited with unexpected code ${exitCode}\nstderr: ${result.stderr.trim()}\nstdout (head): ${result.stdout.slice(0, 400)}`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(result.stdout);
  } catch (err) {
    throw new Error(`CLI output is not valid JSON: ${(err as Error).message}\nstdout (head): ${result.stdout.slice(0, 400)}`);
  }
  const obj = asObject(parsed, "CLI report");
  const tasks = asObject(obj.tasks, "CLI report.tasks");
  return { tasks: asArray(tasks.tasks, "CLI report.tasks.tasks") as readonly CliTaskRow[] };
}

export function assertCliMatches(
  cli: { readonly tasks: readonly CliTaskRow[] },
  expected: readonly { readonly task_id: string; readonly status: string }[],
): void {
  const byId = new Map(cli.tasks.map((row) => [row.task_id, row]));
  for (const want of expected) {
    const row = byId.get(want.task_id);
    if (!row) throw new Error(`CLI did not report task ${want.task_id}`);
    if (!row.dispatch_preflight) {
      throw new Error(`CLI did not attach dispatch_preflight to ${want.task_id}`);
    }
    if (row.dispatch_preflight.status !== want.status) {
      throw new Error(
        `CLI dispatch_preflight mismatch for ${want.task_id}: got ${row.dispatch_preflight.status}, expected ${want.status}`,
      );
    }
  }
}
