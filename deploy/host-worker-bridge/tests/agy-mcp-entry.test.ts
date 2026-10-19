// Proves AGY worker MCP routing never falls back to operator credentials.
import { describe, expect, test } from "bun:test";
import { agyWorkerMcpArgs } from "../src/agy-mcp-entry";

const credentials = { DATACORE_RUNTIME_URL: "https://runtime.example", DATACORE_RUNTIME_BEARER_TOKEN: "private-test-token" };
describe("AGY MCP identity routing", () => {
  test("keeps the existing operator connection only outside dispatch", () => {
    expect(agyWorkerMcpArgs({})).toBeNull();
  });
  test("routes both dispatched roles to their own scoped bundle", () => {
    expect(agyWorkerMcpArgs({ ...credentials, DATACORE_AGENT_ID: "agy@gemini-3.8-flash-high" })).toEqual(["--agent-id=agy@gemini-3.8-flash-high", "--tool-bundle=implementation_worker"]);
    expect(agyWorkerMcpArgs({ ...credentials, DATACORE_AGENT_ID: "agy-review@gemini-3.8-flash-high" })).toEqual(["--agent-id=agy-review@gemini-3.8-flash-high", "--tool-bundle=review_worker"]);
  });
  test("never substitutes the operator connection for missing worker credentials", () => {
    expect(() => agyWorkerMcpArgs({ DATACORE_AGENT_ID: "agy-review@gemini-3.8-flash-high" })).toThrow(/inherited Runtime/);
    expect(() => agyWorkerMcpArgs({ ...credentials, DATACORE_AGENT_ID: "codex-worker@gpt-6-luna" })).toThrow(/non-AGY/);
    expect(() => agyWorkerMcpArgs({ ...credentials, DATACORE_AGENT_ID: "agy-review@not-registered" })).toThrow();
  });
});
