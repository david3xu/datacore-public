import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  MEMORY_ACCESS_PATTERNS,
  ROLE_GUIDANCE_CONTRACT,
} from "../../src/features/memory/access-patterns.ts";

/**
 * Phase 5 contract: front_door_briefing.role_guidance now carries
 * memory_access_patterns telling workers which Runtime tool to call
 * (datacore:search vs warm_start vs full briefing) when they need
 * context.
 *
 * This test pins:
 *   1. The exported constants have the expected shape.
 *   2. The constants and the MCP output_schema JSON contract DO NOT
 *      DRIFT — adding a recipe in code without updating the contract
 *      (or vice versa) fails this test.
 *
 * Same pattern as briefing-cache-hints.test.ts (Phase 4.5): cross-
 * validating impl vs. contract catches both directions of drift.
 */
describe("memory access patterns (Phase 5)", () => {
  test("ROLE_GUIDANCE_CONTRACT is v4 (retired CLI hints are removed)", () => {
    expect(ROLE_GUIDANCE_CONTRACT).toBe("datacore_ai_team_role_guidance_v4");
  });

  test("MEMORY_ACCESS_PATTERNS has the documented top-level fields", () => {
    expect(MEMORY_ACCESS_PATTERNS.default_strategy.length).toBeGreaterThan(0);
    expect(MEMORY_ACCESS_PATTERNS.tool_cost_signal.length).toBeGreaterThan(0);
    expect(MEMORY_ACCESS_PATTERNS.recipes.length).toBeGreaterThan(0);
    expect(MEMORY_ACCESS_PATTERNS.anti_patterns.length).toBeGreaterThan(0);
  });

  test("every recipe has intent + tool + params + example", () => {
    for (const recipe of MEMORY_ACCESS_PATTERNS.recipes) {
      expect(recipe.intent.length).toBeGreaterThan(0);
      expect(recipe.tool.length).toBeGreaterThan(0);
      expect(recipe.params).toBeDefined();
      expect(typeof recipe.params).toBe("object");
      expect(recipe.example.length).toBeGreaterThan(0);
    }
  });

  test("at least one recipe uses datacore:search (the cheapest tool)", () => {
    const searchRecipes = MEMORY_ACCESS_PATTERNS.recipes.filter(
      (r) => r.tool === "datacore:search",
    );
    expect(searchRecipes.length).toBeGreaterThan(0);
  });

  test("at least one recipe uses datacore:warm_start (mid-task reorient)", () => {
    const warmStartRecipes = MEMORY_ACCESS_PATTERNS.recipes.filter(
      (r) => r.tool === "datacore:warm_start",
    );
    expect(warmStartRecipes.length).toBeGreaterThan(0);
  });

  test("the MCP contract bumped role_guidance.contract const to v3", () => {
    const contractPath = join(
      import.meta.dir,
      "../../contracts/mcp/front_door_briefing.json",
    );
    const contract = JSON.parse(readFileSync(contractPath, "utf8")) as {
      output_schema: {
        properties: {
          role_guidance: {
            required: string[];
            properties: {
              contract: { const: string };
              worker_catalog: {
                items: {
                  required: string[];
                  properties: {
                    model_aliases: { type: string; minItems: number };
                    default_model_alias: { type: string };
                    default_worker_pattern: { type: string };
                  };
                };
              };
              memory_access_patterns?: {
                type: string;
                required: string[];
              };
            };
          };
        };
      };
    };

    const rg = contract.output_schema.properties.role_guidance;
    expect(rg.properties.contract.const).toBe(ROLE_GUIDANCE_CONTRACT);
    expect(rg.properties.worker_catalog.items.required).toContain("model_aliases");
    expect(rg.properties.worker_catalog.items.required).not.toContain("default_model_alias");
    for (const retiredHint of ["fallback_cli", "recommended_mode", "lean_wrapper_candidate"]) {
      expect(rg.properties.worker_catalog.items.required).not.toContain(retiredHint);
      expect(rg.properties.worker_catalog.items.properties).not.toHaveProperty(retiredHint);
    }
    expect(rg.properties.worker_catalog.items.required).not.toContain("default_worker_pattern");
    expect(rg.properties.worker_catalog.items.properties.model_aliases.type).toBe("array");
    expect(rg.properties.worker_catalog.items.properties.model_aliases.minItems).toBeGreaterThan(0);
    expect(rg.required).toContain("memory_access_patterns");
    expect(rg.properties.memory_access_patterns).toBeDefined();
    expect(rg.properties.memory_access_patterns!.type).toBe("object");
    // The contract requires the same 4 top-level fields the impl emits.
    expect(rg.properties.memory_access_patterns!.required).toContain("default_strategy");
    expect(rg.properties.memory_access_patterns!.required).toContain("tool_cost_signal");
    expect(rg.properties.memory_access_patterns!.required).toContain("recipes");
    expect(rg.properties.memory_access_patterns!.required).toContain("anti_patterns");
  });

  test("Phase 8: a recipe exists to WRITE a handoff note (datacore:log_event with task_id + directed_to)", () => {
    const handoffWriteRecipes = MEMORY_ACCESS_PATTERNS.recipes.filter(
      (r) => r.tool === "datacore:log_event" && (r.params as Record<string, unknown>).task_id !== undefined,
    );
    expect(handoffWriteRecipes.length).toBeGreaterThan(0);
    // The recipe must mention directed_to in params so workers know how to
    // route the note to the next worker/phase.
    const directedRecipes = handoffWriteRecipes.filter(
      (r) => "directed_to" in (r.params as Record<string, unknown>),
    );
    expect(directedRecipes.length).toBeGreaterThan(0);
  });

  test("Phase 8: a recipe exists to READ handoff notes for the current task", () => {
    const handoffReadRecipes = MEMORY_ACCESS_PATTERNS.recipes.filter(
      (r) =>
        r.tool === "datacore:search"
        && (r.params as Record<string, unknown>).type === "note"
        && "task_id" in (r.params as Record<string, unknown>),
    );
    expect(handoffReadRecipes.length).toBeGreaterThan(0);
  });

  test("Phase 8: handoff recipes reference the canonical note type (no new event type)", () => {
    // Phase 8 deliberately reuses the existing note event primitive rather
    // than introducing task_scratchpad. This test pins that decision so a
    // future contributor doesn't silently swap in a new type.
    const handoffRecipes = MEMORY_ACCESS_PATTERNS.recipes.filter(
      (r) => {
        const params = r.params as Record<string, unknown>;
        return "task_id" in params && (params.type === "note" || (r.tool === "datacore:log_event" && params.type === "note"));
      },
    );
    expect(handoffRecipes.length).toBeGreaterThan(0);
    // Specifically: at least 2 recipes (one write, one read)
    expect(handoffRecipes.length).toBeGreaterThanOrEqual(2);
  });
});
