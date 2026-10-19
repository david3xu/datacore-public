import { describe, expect, test } from "bun:test";

import { handleWarmStart } from "../../src/features/context/handlers.js";
import type { ContextService } from "../../src/features/context/service.js";
import { ConfigurationError } from "../../src/platform/errors/index.js";

describe("context HTTP schema errors", () => {
  test("retain dotted field names and full validation errors", async () => {
    const contextService = {
      assembleWarmStart: async () => ({}),
    } as unknown as ContextService;

    try {
      await handleWarmStart(new Request("http://localhost/api/v1/warm-start", {
        body: JSON.stringify({ agent: "test-agent", unexpected: true }),
        headers: { "content-type": "application/json" },
        method: "POST",
      }), contextService);
      throw new Error("Expected unknown warm-start request field to be rejected");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigurationError);
      expect(error).toMatchObject({
        message: "must NOT have additional properties",
        status: 422,
        detail: {
          field: "unexpected",
          errors: [
            {
              path: "/unexpected",
              message: "must NOT have additional properties",
              keyword: "additionalProperties",
              additionalProperty: "unexpected",
            },
          ],
        },
      });
    }
  });
});
