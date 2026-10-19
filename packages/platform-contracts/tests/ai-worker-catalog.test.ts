import { describe, expect, test } from "bun:test";

import {
  AI_WORKER_CATALOG,
  AGY_CLI_MODEL_ALIASES,
  aiWorkerAgentId,
  canonicalAzureModelAlias,
  defaultProfileAiWorkerProfiles,
  findAiWorkerByAgentFamily,
} from "../ai-worker-catalog.ts";

describe("AI worker catalog", () => {
  test("the Codex fleet uses the selected GPT-6 models with Luna as the default", () => {
    const reviewer = findAiWorkerByAgentFamily("codex-review");
    const worker = findAiWorkerByAgentFamily("codex-worker");
    expect(reviewer?.defaultModelAlias).toBe("gpt-6-luna");
    expect(worker?.defaultModelAlias).toBe("gpt-6-luna");
    for (const family of [reviewer, worker]) {
      expect(family?.modelAliases).toEqual([
        "gpt-6.1-sol",
        "gpt-6-astra",
        "gpt-6-sol",
        "gpt-6-luna",
      ]);
    }
  });

  test("registers the selected official AgY models without inventing a default", () => {
    const implementation = findAiWorkerByAgentFamily("agy");
    const reviewer = findAiWorkerByAgentFamily("agy-review");
    expect(implementation?.cli).toBe("agy");
    expect(reviewer?.cli).toBe("agy");
    expect(implementation?.modelAliases).toEqual(AGY_CLI_MODEL_ALIASES);
    expect(reviewer?.modelAliases).toEqual(AGY_CLI_MODEL_ALIASES);
    expect(implementation?.defaultModelAlias).toBeUndefined();
    expect(reviewer?.defaultModelAlias).toBeUndefined();
    expect(implementation?.inDefaultProfile).toBe(false);
    expect(reviewer?.inDefaultProfile).toBe(false);
  });

  test("exposes the supported worker roster in deterministic order", () => {
    const families = AI_WORKER_CATALOG.map((worker) => worker.agentFamily);
    expect(families).toEqual([
      "claude-worker",
      "claude-review",
      "codex-worker",
      "codex-review",
      "agy",
      "agy-review",
    ]);
    expect(AI_WORKER_CATALOG).toHaveLength(families.length);
  });

  test("generates exactly the declared worker identities", () => {
    const generated = AI_WORKER_CATALOG
      .flatMap((worker) =>
        worker.modelAliases.map((modelAlias) =>
          aiWorkerAgentId(worker.agentFamily, modelAlias),
        ),
      )
      .sort();

    expect(generated).toEqual([
      "agy-review@claude-opus-4-6-thinking",
      "agy-review@claude-sonnet-4-6",
      "agy-review@gemini-3.1-pro-high",
      "agy-review@gemini-3.6-flash-high",
      "agy-review@gemini-3.7-flash-high",
      "agy-review@gemini-3.8-flash-high",
      "agy-review@gpt-oss-120b-medium",
      "agy@claude-opus-4-6-thinking",
      "agy@claude-sonnet-4-6",
      "agy@gemini-3.1-pro-high",
      "agy@gemini-3.6-flash-high",
      "agy@gemini-3.7-flash-high",
      "agy@gemini-3.8-flash-high",
      "agy@gpt-oss-120b-medium",
      "claude-review@haiku",
      "claude-review@opus",
      "claude-review@sonnet",
      "claude-worker@haiku",
      "claude-worker@opus",
      "claude-worker@sonnet",
      "codex-review@gpt-6-astra",
      "codex-review@gpt-6-luna",
      "codex-review@gpt-6-sol",
      "codex-review@gpt-6.1-sol",
      "codex-worker@gpt-6-astra",
      "codex-worker@gpt-6-luna",
      "codex-worker@gpt-6-sol",
      "codex-worker@gpt-6.1-sol",
    ]);
    expect(generated.some((id) => id.endsWith("@fable"))).toBe(false);
    expect(generated.some((id) => id.includes("@azure-"))).toBe(false);

    const defaults = defaultProfileAiWorkerProfiles().map((profile) => profile.agent_id);
    expect(defaults).toEqual([
      "claude-worker@sonnet",
      "claude-review@opus",
      "codex-worker@gpt-6-luna",
      "codex-review@gpt-6-luna",
    ]);
    for (const identity of defaults) {
      expect(generated).toContain(identity);
    }
  });

  test("implementation and review use distinct identities", () => {
    // Role-skill resolution is first-match, so implementation and review need
    // separate identities to receive their respective tool bundles.
    const worker = findAiWorkerByAgentFamily("claude-worker");
    expect(worker).toBeDefined();
    expect(worker?.phases).toContain("implementation");
    expect(worker?.phases).toContain("rework");
    expect(worker?.phases).not.toContain("review");

    const reviewer = findAiWorkerByAgentFamily("claude-review");
    expect(reviewer).toBeDefined();
    expect(reviewer?.phases).toEqual(["review"]);

    // Distinct identities, not one family carrying both phase sets.
    expect(worker?.agentFamily).not.toBe(reviewer?.agentFamily);
  });


  test("builds canonical worker agent ids", () => {
    expect(aiWorkerAgentId("codex-review", "gpt-6-luna")).toBe("codex-review@gpt-6-luna");
  });

  test("normalizes Azure deployment names to catalog aliases", () => {
    expect(canonicalAzureModelAlias("gpt-5.6-sol")).toBe("azure-gpt-5.6-sol");
    expect(canonicalAzureModelAlias("Kimi-K2.6")).toBe("azure-kimi-k2.6");
  });
});
