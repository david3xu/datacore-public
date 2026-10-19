import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  CACHE_HINTS_SCHEMA_VERSION,
  CACHE_HINTS_STABLE_FIELDS,
} from "../../src/features/front-door/briefing.ts";

/**
 * Phase 4.5 contract: front_door_briefing emits cache_hints declaring
 * which top-level fields are stable across calls. Consumers (Claude
 * Desktop, future wrappers) use these to apply provider-specific
 * prompt-cache markers when constructing LLM prompts.
 *
 * This test pins:
 *   1. The exported constants have the expected shape.
 *   2. The constants and the MCP output_schema JSON contract DO NOT
 *      DRIFT — adding a stable field in code without updating the
 *      contract (or vice versa) fails this test.
 *
 * Without this cross-validation, an implementer who adds a new stable
 * field to CACHE_HINTS_STABLE_FIELDS but forgets to update the contract
 * would ship a response that violates its own published schema, and
 * external consumers reading the contract would miss the new field.
 */
describe("briefing cache_hints (Phase 4.5)", () => {
  test("schema version is 1 (initial contract)", () => {
    expect(CACHE_HINTS_SCHEMA_VERSION).toBe(1);
  });

  test("stable fields list is non-empty and contains the documented entries", () => {
    expect(CACHE_HINTS_STABLE_FIELDS.length).toBeGreaterThan(0);
    // The two fields known to be stable as of v1:
    //   - role_guidance: compiled-in AI worker catalog + assignment patterns
    //   - worker_liveness_caveat: fixed advisory string
    expect(CACHE_HINTS_STABLE_FIELDS).toContain("role_guidance");
    expect(CACHE_HINTS_STABLE_FIELDS).toContain("worker_liveness_caveat");
  });

  test("every stable field is a documented top-level field in the MCP contract", () => {
    const contractPath = join(
      import.meta.dir,
      "../../contracts/mcp/front_door_briefing.json",
    );
    const contract = JSON.parse(readFileSync(contractPath, "utf8")) as {
      output_schema: {
        properties: Record<string, unknown>;
      };
    };
    const documentedFields = new Set(
      Object.keys(contract.output_schema.properties),
    );

    for (const stableField of CACHE_HINTS_STABLE_FIELDS) {
      expect(documentedFields.has(stableField)).toBe(true);
    }
  });

  test("the MCP contract declares cache_hints with the same schema_version", () => {
    const contractPath = join(
      import.meta.dir,
      "../../contracts/mcp/front_door_briefing.json",
    );
    const contract = JSON.parse(readFileSync(contractPath, "utf8")) as {
      output_schema: {
        required: string[];
        properties: {
          cache_hints?: {
            type: string;
            properties: {
              schema_version: { const: number };
              stable_fields: { items: { type: string } };
            };
            required: string[];
            additionalProperties: boolean;
          };
        };
      };
    };

    // cache_hints is REQUIRED in the response contract.
    expect(contract.output_schema.required).toContain("cache_hints");

    // The schema's schema_version const matches the implementation.
    const ch = contract.output_schema.properties.cache_hints;
    expect(ch).toBeDefined();
    expect(ch!.type).toBe("object");
    expect(ch!.properties.schema_version.const).toBe(CACHE_HINTS_SCHEMA_VERSION);

    // The schema's stable_fields is an array of strings.
    expect(ch!.properties.stable_fields.items.type).toBe("string");

    // The schema is closed — additionalProperties: false — so future
    // version bumps go through schema_version, not arbitrary new keys.
    expect(ch!.additionalProperties).toBe(false);

    // Both schema_version and stable_fields are required keys.
    expect(ch!.required).toContain("schema_version");
    expect(ch!.required).toContain("stable_fields");
  });
});
