/**
 * Invariant: the set of supported event types is declared in exactly one
 * place in the codebase, and every other site that needs it imports from
 * that place rather than redeclaring.
 *
 * Source: `docs/archive/reviews/issues/slices-1-6-issues.md` M3.
 * Related: ADR 0003 (single source of truth for HTTP and MCP contracts).
 *
 * Status: ENFORCED. `types.ts` is the sole runtime declaration site.
 * `envelope.ts` and `transport/mcp/index.ts` no longer hold local copies.
 *
 * If slice 7 later renames `src/platform/events/types.ts` to
 * `src/platform/contracts/vocab.ts`, update the file path in the
 * regexes below.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "bun:test";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");

function read(relative: string): string {
  return readFileSync(join(REPO_ROOT, relative), "utf8");
}

describe("invariant: event-type vocabulary has a single source", () => {
  test("MCP transport does not hardcode the event-type list inline", () => {
    const mcp = read("src/transport/mcp/index.ts");
    expect(mcp).not.toMatch(/"task_start"[\s\S]{0,200}"task_fail"/);
  });

  test("SUPPORTED_EVENT_TYPES is declared in exactly one file", () => {
    const envelope = read("src/platform/events/envelope.ts");
    const types = read("src/platform/events/types.ts");
    const mcp = read("src/transport/mcp/index.ts");

    const envelopeDecl = /const SUPPORTED_EVENT_TYPES\s*=/.test(envelope);
    const typesDecl = /export const SUPPORTED_EVENT_TYPES\s*=/.test(types);
    const mcpDecl = /const SUPPORTED_EVENT_TYPES\s*=/.test(mcp);

    expect(typesDecl).toBe(true);
    expect(envelopeDecl).toBe(false);
    expect(mcpDecl).toBe(false);
  });

  test("log_event contract exposes ledger events", () => {
    const contract = JSON.parse(read("contracts/mcp/log_event.json")) as {
      readonly input_schema?: {
        readonly properties?: {
          readonly type?: { readonly enum?: readonly string[] };
        };
      };
    };
    const eventTypes = contract.input_schema?.properties?.type?.enum ?? [];
    expect(eventTypes).toContain("ledger_create");
    expect(eventTypes).toContain("ledger_revise");
    expect(eventTypes).toContain("ledger_link");
    expect(eventTypes).toContain("ledger_close");
  });

});
