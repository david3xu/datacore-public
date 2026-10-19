import { describe, expect, test } from "bun:test";

import { hostedMcpBridgeOptions } from "../src/hosted-mcp-bridge";

describe("hosted worker MCP bridge", () => {
  test("forwards the dispatched worker identity with its role bundle", () => {
    expect(
      hostedMcpBridgeOptions(
        ["--agent-id=codex-worker@gpt-6-luna", "--tool-bundle=implementation_worker"],
        {
          DATACORE_RUNTIME_BEARER_TOKEN: "bridge-token",
          DATACORE_RUNTIME_URL: "https://runtime.example/",
        },
      ),
    ).toMatchObject({
      bearerToken: "bridge-token",
      forwardedAgentId: "codex-worker@gpt-6-luna",
      runtimeMcpUrl: "https://runtime.example/mcp",
      toolBundle: "implementation_worker",
    });
  });

  test("rejects a bundle that does not match the worker role", () => {
    expect(() =>
      hostedMcpBridgeOptions(
        ["--agent-id=codex-worker@gpt-6-luna", "--tool-bundle=review_worker"],
        {
          DATACORE_RUNTIME_BEARER_TOKEN: "bridge-token",
          DATACORE_RUNTIME_URL: "https://runtime.example",
        },
      ),
    ).toThrow('Worker "codex-worker@gpt-6-luna" is not granted MCP bundle "review_worker".');
  });

  test("preserves the separate review identity and review bundle", () => {
    expect(
      hostedMcpBridgeOptions(
        ["--agent-id=codex-review@gpt-6-luna", "--tool-bundle=review_worker"],
        {
          DATACORE_RUNTIME_BEARER_TOKEN: "bridge-token",
          DATACORE_RUNTIME_URL: "https://runtime.example",
        },
      ),
    ).toMatchObject({
      forwardedAgentId: "codex-review@gpt-6-luna",
      toolBundle: "review_worker",
    });
  });
});
