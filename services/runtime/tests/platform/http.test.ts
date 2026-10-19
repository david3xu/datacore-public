import { describe, expect, test } from "bun:test";

import {
  ConfigurationError,
  isDatacoreError,
} from "../../src/platform/errors/index.ts";
import { toErrorResponse } from "../../src/platform/http/index.ts";
import { createHttpHandler } from "../../src/transport/http/index.ts";

describe("platform/http error mapping", () => {
  test("recognizes native Datacore errors", () => {
    expect(
      isDatacoreError(
        new ConfigurationError('"limit" must be an integer.', 422, {
          parameter: "limit",
          value: "10abc",
        }),
      ),
    ).toBe(true);
  });

  test("maps structurally equivalent Datacore errors to published responses", async () => {
    const detachedError = Object.assign(new Error('"limit" must be an integer.'), {
      detail: {
        parameter: "limit",
        value: "10abc",
      },
      errorClass: "configuration_error" as const,
      status: 422,
    });

    expect(isDatacoreError(detachedError)).toBe(true);

    const response = toErrorResponse(detachedError);
    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toEqual({
      error: {
        class: "configuration_error",
        detail: {
          parameter: "limit",
          value: "10abc",
        },
        message: '"limit" must be an integer.',
      },
    });
  });

  test("maps malformed percent-encoded task path params to a 400", async () => {
    const handler = createHttpHandler({} as any);
    const response = await handler(new Request("http://runtime.test/api/v1/tasks/%E0%A4%A", { method: "PATCH" }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: {
        class: "configuration_error",
        message: "Path parameter must be valid percent-encoding.",
      },
    });
  });

  test("maps task path params outside the published schema to a 400", async () => {
    const handler = createHttpHandler({} as any);
    const response = await handler(new Request("http://runtime.test/api/v1/tasks/task.1", { method: "PATCH" }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: {
        class: "configuration_error",
        detail: {
          parameter: "task_id",
          value: "task.1",
        },
        message: "Path parameter does not match the published schema.",
      },
    });
  });

  test("serves /version without auth or readiness dependencies", async () => {
    const handler = createHttpHandler({
      identityService: {
        authenticateRequest: () => {
          throw new Error("auth should not run for /version");
        },
      },
    } as any);

    const response = await handler(new Request("http://runtime.test/version"));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      service: "datacore",
      version: expect.any(String),
    });
  });

  test("denies agent creation before dispatch when the identity lacks admin", async () => {
    let createAgentCalled = false;
    const handler = createHttpHandler({
      identityService: {
        authenticateRequest: async () => ({
          authenticatedAgentId: "legacy-shared",
          effectiveAgentId: "legacy-shared",
          legacyShared: true,
          scopes: [
            "events:read",
            "events:write",
            "tasks:read",
            "tasks:write",
            "facts:read",
            "facts:rebuild",
          ],
        }),
        createAgent: async () => {
          createAgentCalled = true;
          throw new Error("agent creation should not run without admin");
        },
      },
    } as any);

    const response = await handler(
      new Request("http://runtime.test/api/v1/agents", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ agent_id: "attempted-admin", scopes: ["admin"] }),
      }),
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: {
        detail: {
          missing_scopes: ["admin"],
          required_scopes: ["admin"],
        },
      },
    });
    expect(createAgentCalled).toBe(false);
  });
});
