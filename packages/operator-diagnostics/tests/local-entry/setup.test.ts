import { describe, expect, test } from "bun:test";
import { createSetupReadyMessage } from "../../src/local-entry/setup";

describe("basic local-entry setup messaging", () => {
  test("renders the ready message with stable next steps", () => {
    expect(createSetupReadyMessage(
      "http://127.0.0.1:43123/mcp",
      "/tmp/basic-local-entry/client-tokens.env",
      "/tmp/basic-local-entry",
    )).toContain('bash scripts/connect-claude-code.sh --output-dir "/tmp/basic-local-entry"');
  });
});
