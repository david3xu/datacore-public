import { describe, expect, test } from "bun:test";
import { DATACORE_ROLE_SKILLS, mcpToolBundlesForDatacoreRoleAgent } from "@datacore/runtime-contracts/role-skills";

describe("@datacore/runtime-contracts role skills", () => {
test("exports canonical role-skill to MCP bundle grants", () => {
    expect(DATACORE_ROLE_SKILLS.map((skill) => skill.skill)).toEqual([
      "lifecycle_operator",
      "front_door",
      "implementation_worker",
      "review_worker",
      "coordinator_operator",
      "graph_specialist",
      "memory_specialist",
    ]);
    expect(mcpToolBundlesForDatacoreRoleAgent("codex-worker@gpt-6-luna")).toEqual([
      "implementation_worker",
    ]);
    for (const unsupportedAgent of [
      "codex@azure-gpt-5.4",
      "lean@azure-gpt-5.4-mini",
      "copilot@azure-gpt-5.5",
      "codex",
      "gemini",
      "deepagents@legacy-model",
      "opencode@legacy-model",
      "pi@legacy-model",
      "pi-lean@legacy-model",
      "goose@legacy-model",
      "goose-lean@legacy-model",
    ]) {
      expect(mcpToolBundlesForDatacoreRoleAgent(unsupportedAgent)).toBeUndefined();
    }
    expect(mcpToolBundlesForDatacoreRoleAgent("claude-review@opus")).toEqual(["review_worker"]);
    expect(mcpToolBundlesForDatacoreRoleAgent("lifecycle-operator@local")).toEqual([
      "lifecycle_operator",
    ]);
    expect(mcpToolBundlesForDatacoreRoleAgent("claude-code-lifecycle-operator")).toEqual([
      "lifecycle_operator",
    ]);
    expect(mcpToolBundlesForDatacoreRoleAgent("claude-desktop-local")).toEqual(["front_door"]);
    expect(mcpToolBundlesForDatacoreRoleAgent("datacore-local-proof-123-claude-desktop")).toEqual([
      "front_door",
    ]);
    expect(mcpToolBundlesForDatacoreRoleAgent("unknown-worker")).toBeUndefined();
  });
});
