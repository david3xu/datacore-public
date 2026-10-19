import { describe, expect, test } from "bun:test";

import { ConfigurationError } from "../../src/platform/errors/index.js";
import { readStartTaskRequest } from "../../src/features/tasks/http-parsing.js";

describe("task HTTP schema errors", () => {
  test("retain dotted field names and full validation errors", async () => {
    try {
      await readStartTaskRequest(new Request("http://localhost/api/v1/tasks", {
        body: JSON.stringify({
          project: "test-project",
          source: "test",
          summary: "Start a task.",
          task_id: "task-1",
          unexpected: true,
        }),
        headers: { "content-type": "application/json" },
        method: "POST",
      }));
      throw new Error("Expected unknown task request field to be rejected");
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
