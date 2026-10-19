import { describe, expect, test } from "bun:test";

import { runtimeAgentTokenCommandArgs } from "../src/runtime-agent-token-commands.ts";

describe("Runtime agent token command arguments", () => {
  test("builds revoke arguments with the agent id", () => {
    expect(runtimeAgentTokenCommandArgs({ kind: "revoke", agentId: "codex-review" })).toEqual([
      "agent-revoke",
      "--agent-id=codex-review",
    ]);
  });

  test("builds create arguments with the agent id before scopes", () => {
    expect(runtimeAgentTokenCommandArgs({ kind: "create", agentId: "codex-review", scopes: "events:write,tasks:read" })).toEqual([
      "agent-create",
      "--agent-id=codex-review",
      "--scopes=events:write,tasks:read",
    ]);
  });
});
