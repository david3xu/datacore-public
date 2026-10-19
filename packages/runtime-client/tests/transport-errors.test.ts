import { describe, expect, test } from "bun:test";
import { createServer } from "node:net";
import { CoordinatorRuntimeClient } from "../src/coordinator.ts";
import { RuntimeClientError } from "../src/errors.ts";
import { GatewayRuntimeClient } from "../src/gateway.ts";
import { jsonResponse } from "./client-test-fixtures.ts";

describe("@datacore/runtime-client Runtime client transport errors", () => {
test("times out when Runtime accepts the connection but never responds", async () => {
    const sockets = new Set<import("node:net").Socket>();
    const hangingServer = createServer((socket) => {
      sockets.add(socket);
      socket.once("close", () => sockets.delete(socket));
      socket.on("data", () => {
        // Keep the TCP connection open without writing HTTP headers.
      });
    });

    await new Promise<void>((resolve, reject) => {
      hangingServer.once("error", reject);
      hangingServer.listen(0, "127.0.0.1", () => resolve());
    });

    try {
      const address = hangingServer.address();
      if (!address || typeof address === "string") {
        throw new Error("Failed to bind hanging Runtime server.");
      }
      const gatewayClient = new GatewayRuntimeClient({
        serviceBearerToken: "service-token",
        timeoutMs: 30,
        url: `http://127.0.0.1:${address.port}`,
      });

      await expect(
        gatewayClient.resolveIdentity({
          bearerToken: "caller-token",
        }),
      ).rejects.toMatchObject({
        message: "Timed out after 30ms waiting for Runtime response.",
        status: 504,
      } satisfies Partial<RuntimeClientError>);
    } finally {
      for (const socket of sockets) {
        socket.destroy();
      }
      await new Promise<void>((resolve) => hangingServer.close(() => resolve()));
    }
  });
test("preserves Runtime error envelope metadata", async () => {
    const server = Bun.serve({
      fetch: () =>
        jsonResponse({
          error: {
            class: "ValidationError",
            detail: {
              field: "task_id",
            },
            message: "task_id is required.",
          },
        }, 400),
      port: 0,
    });

    try {
      const client = new CoordinatorRuntimeClient({
        bearerToken: "coordinator-token",
        taskScanLimit: 10,
        url: `http://127.0.0.1:${server.port}`,
      });

      await expect(client.listTasks()).rejects.toMatchObject({
        detail: {
          field: "task_id",
        },
        errorClass: "ValidationError",
        message: "task_id is required.",
        status: 400,
      } satisfies Partial<RuntimeClientError>);
    } finally {
      await server.stop(true);
    }
  });
});
