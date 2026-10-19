/**
 * Single source of truth for numeric bounds and runtime defaults shared
 * across feature services and transports.
 *
 * Two kinds of value live here, and the distinction matters:
 *
 *  1. PUBLISHED BOUNDS — values that also appear as `minimum` / `maximum`
 *     in `contracts/`. These are READ FROM the contracts at startup so
 *     the runtime cannot disagree with the published schema. If the
 *     contract changes, the constant updates automatically.
 *
 *  2. RUNTIME DEFAULTS — values the server uses when a client omits an
 *     optional input (e.g. `LIMIT_DEFAULT`). These have no contract
 *     equivalent because the server picks them; they live here as the
 *     declaration site so no feature redeclares them.
 *
 * If a third kind appears (e.g. operator-tunable values from env), it
 * gets its own clearly-labelled section and a comment explaining why
 * it does not belong with either of the two above.
 */

import { readFileSync } from "node:fs";
import { resolve as resolvePath } from "node:path";

import { resolveRuntimeAsset } from "../runtime-assets.js";

function contractsDir(): string {
  return resolveRuntimeAsset(import.meta.url, "contracts");
}

interface Schema {
  readonly properties?: Record<string, Schema>;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly type?: string;
}

function readSchema(relativePath: string): Schema {
  const abs = resolvePath(contractsDir(), relativePath);
  return JSON.parse(readFileSync(abs, "utf8")) as Schema;
}

/**
 * Walk a JSON-Schema document by JSON-Pointer path and return the
 * `maximum` value at the destination. Throws if the path or the bound
 * is missing — a missing bound here means the contract has drifted
 * from this module, which is exactly the kind of thing we want to fail
 * loudly at startup rather than silently default.
 */
function readMaximumAt(schema: Schema, pointer: readonly string[]): number {
  // Walk the JSON-Pointer-like path. At each step, prefer a direct
  // property on the schema (handles MCP wrappers like `input_schema`)
  // and fall back to `.properties[segment]` (handles standard JSON
  // Schema property descent). This covers both HTTP contracts (no
  // wrapper) and MCP contracts (`input_schema` / `output_schema`
  // wrappers).
  let cursor: Schema = schema;
  for (const segment of pointer) {
    const viaProperties = cursor.properties?.[segment];
    const direct = (cursor as Record<string, Schema | undefined>)[segment];
    // Prefer JSON-Schema property descent; fall back to direct child for
    // wrapper objects like MCP `input_schema`.
    const next = viaProperties ?? direct;
    if (!next) {
      throw new Error(
        `Contract bound missing: schema has no path at "${pointer.join("/")}".`,
      );
    }
    cursor = next;
  }
  if (typeof cursor.maximum !== "number") {
    throw new Error(
      `Contract bound missing: "${pointer.join("/")}" has no numeric maximum.`,
    );
  }
  return cursor.maximum;
}

// ─── PUBLISHED BOUNDS — derived from contracts ───────────────────────
//
// These values appear in the published JSON Schemas. Reading them here
// means a contract change is the SINGLE place you change the bound;
// every feature service picks it up automatically. If two contracts
// disagree on the same bound (e.g. mcp/search.json vs mcp/get_facts.json
// both publish `maximum: 100` for `limit`), we read one and assert the
// others match — drift between contracts is itself a bug.

const searchSchema = readSchema("mcp/search.json");
const getFactsSchema = readSchema("mcp/get_facts.json");
const getQuestionsSchema = readSchema("mcp/get_questions.json");
const getTasksSchema = readSchema("mcp/get_tasks.json");
const claimTaskHttpSchema = readSchema("http/task-claim-request.json");
const claimTaskMcpSchema = readSchema("mcp/claim_task.json");
const warmStartHttpSchema = readSchema("http/warm-start-request.json");
const warmStartMcpSchema = readSchema("mcp/warm_start.json");

/**
 * Maximum value of the `limit` query parameter on list-shaped reads
 * (events, search, facts, questions, tasks). Sourced from
 * `mcp/search.json` and cross-checked against the other list-shaped MCP
 * contracts.
 */
export const LIMIT_MAX: number = (() => {
  const fromSearch = readMaximumAt(searchSchema, ["input_schema", "limit"]);
  const fromFacts = readMaximumAt(getFactsSchema, ["input_schema", "limit"]);
  const fromQuestions = readMaximumAt(getQuestionsSchema, ["input_schema", "limit"]);
  const fromTasks = readMaximumAt(getTasksSchema, ["input_schema", "limit"]);
  if (
    fromSearch !== fromFacts ||
    fromSearch !== fromQuestions ||
    fromSearch !== fromTasks
  ) {
    throw new Error(
      `Contract drift: limit maximum disagrees across mcp contracts ` +
        `(search=${fromSearch}, get_facts=${fromFacts}, get_questions=${fromQuestions}, get_tasks=${fromTasks}).`,
    );
  }
  return fromSearch;
})();

/**
 * Maximum value of the `limit` parameter on warm-start. Read from the
 * HTTP and MCP contracts; both must agree.
 */
export const WARM_START_LIMIT_MAX: number = (() => {
  const fromHttp = readMaximumAt(warmStartHttpSchema, ["limit"]);
  const fromMcp = readMaximumAt(warmStartMcpSchema, ["input_schema", "limit"]);
  if (fromHttp !== fromMcp) {
    throw new Error(
      `Contract drift: warm-start limit maximum disagrees ` +
        `(http=${fromHttp}, mcp=${fromMcp}).`,
    );
  }
  return fromHttp;
})();

/**
 * Maximum value of the `budget_tokens` parameter on warm-start. Same
 * cross-contract check as `WARM_START_LIMIT_MAX`.
 */
export const WARM_START_BUDGET_TOKENS_MAX: number = (() => {
  const fromHttp = readMaximumAt(warmStartHttpSchema, ["budget_tokens"]);
  const fromMcp = readMaximumAt(warmStartMcpSchema, ["input_schema", "budget_tokens"]);
  if (fromHttp !== fromMcp) {
    throw new Error(
      `Contract drift: warm-start budget_tokens maximum disagrees ` +
        `(http=${fromHttp}, mcp=${fromMcp}).`,
    );
  }
  return fromHttp;
})();

/**
 * Maximum value of the `lease_seconds` parameter on task-claim. Read
 * from the HTTP and MCP contracts; both must agree.
 */
export const TASK_LEASE_SECONDS_MAX: number = (() => {
  const fromHttp = readMaximumAt(claimTaskHttpSchema, ["lease_seconds"]);
  const fromMcp = readMaximumAt(claimTaskMcpSchema, ["input_schema", "lease_seconds"]);
  if (fromHttp !== fromMcp) {
    throw new Error(
      `Contract drift: task-claim lease_seconds maximum disagrees ` +
        `(http=${fromHttp}, mcp=${fromMcp}).`,
    );
  }
  return fromHttp;
})();

// ─── RUNTIME DEFAULTS — server policy, no contract equivalent ────────
//
// These are not published as bounds in any schema. They are the values
// the server picks when an optional client input is omitted. Living
// here means the choice is one-place declarative; living in three
// service files means it is three-place by-convention.

/** Default `limit` when the client omits it on list-shaped reads. */
export const LIMIT_DEFAULT = 20;

/** Default warm-start `limit` when the client omits it. */
export const WARM_START_LIMIT_DEFAULT = 5;

/**
 * Maximum `budget_tokens` for front_door_briefing. Server-policy bound;
 * the briefing tool validates against this at parse time.
 */
export const FRONT_DOOR_BRIEFING_BUDGET_TOKENS_MAX = 8000;

/** Default task-claim lease duration in seconds when omitted. */
export const TASK_LEASE_SECONDS_DEFAULT = 900;

/** Default log level when DATACORE_LOG_LEVEL is unset. */
export const LOG_LEVEL_DEFAULT = "info";

/**
 * Storage schema version the runtime expects. Bumped only by a
 * deliberate migration that ships with `src/adapters/storage/postgres/schema.sql`
 * changes. Surfaced in /ready so an operator can compare the runtime's
 * expected version against what's actually in the database.
 *
 * Today the schema is applied idempotently by the selected storage
 * adapter's `init()` implementation and there is no separate migration
 * runner — the constant is the runtime's declaration; mismatch
 * detection is the next migration step.
 */
export const STORAGE_SCHEMA_VERSION = 1;
