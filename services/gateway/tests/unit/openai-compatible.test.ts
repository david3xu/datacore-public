import { afterEach, describe, expect, it } from "bun:test";
import { createServer, type Server, type Socket } from "node:net";

import { OpenAiCompatibleProviderAdapter } from "../../src/provider/openai-compatible.js";
import { startOpenAiCompatibleStubServer, type OpenAiCompatibleStubServer } from "../../support/openai-compatible-stub.js";

let currentProvider: OpenAiCompatibleStubServer | undefined;
let currentRawServer: Server | undefined;
const currentRawSockets = new Set<Socket>();


async function startHeaderOnlyProvider(): Promise<string> {
  currentRawServer = createServer((socket) => {
    currentRawSockets.add(socket);
    socket.once("close", () => currentRawSockets.delete(socket));
    socket.once("data", () => {
      socket.write("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{\"choices\":");
    });
  });

  await new Promise<void>((resolve, reject) => {
    currentRawServer?.once("error", reject);
    currentRawServer?.listen(0, "127.0.0.1", () => resolve());
  });

  const address = currentRawServer.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to bind raw provider server.");
  }

  return `http://127.0.0.1:${address.port}`;
}

async function fetchHealthWithRetry(url: string): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      const response = await fetch(`${url}/health`);
      if (response.ok) {
        return response;
      }
      lastError = new Error(`Health endpoint returned HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await Bun.sleep(25 * (attempt + 1));
  }
  throw lastError;
}

afterEach(async () => {
  await currentProvider?.stop();
  currentProvider = undefined;
  for (const socket of currentRawSockets) {
    socket.destroy();
  }
  currentRawSockets.clear();
  if (currentRawServer) {
    await new Promise<void>((resolve) => currentRawServer?.close(() => resolve()));
    currentRawServer = undefined;
  }
});

describe("OpenAiCompatibleProviderAdapter", () => {
  it("maps the normalized request into a chat-completions call", async () => {
    currentProvider = startOpenAiCompatibleStubServer({
      apiKey: "provider-token",
    });

    const adapter = new OpenAiCompatibleProviderAdapter({
      adapter: "openai-compatible",
      apiKey: "provider-token",
      baseUrl: currentProvider.url,
      requestPath: "/v1/chat/completions",
      timeoutMs: 1000,
    });

    const result = await adapter.execute({
      input: "hello upstream",
      model: "gpt-4o-mini",
      provider: "openai-compatible",
      requestId: "req-openai",
    });

    expect(result).toMatchObject({
      outputText: "stub:gpt-4o-mini:hello upstream",
      usage: {
        input_tokens: 2,
      },
    });
    expect(currentProvider.requests).toHaveLength(1);
    expect(currentProvider.requests[0]?.body).toMatchObject({
      messages: [
        {
          content: "hello upstream",
          role: "user",
        },
      ],
      model: "gpt-4o-mini",
      stream: false,
    });
  });


  it("preserves a path-prefixed provider base URL", async () => {
    currentProvider = startOpenAiCompatibleStubServer({
      apiKey: "provider-token",
    });

    const adapter = new OpenAiCompatibleProviderAdapter({
      adapter: "openai-compatible",
      apiKey: "provider-token",
      baseUrl: `${currentProvider.url}/v1`,
      requestPath: "/chat/completions",
      timeoutMs: 1000,
    });

    const result = await adapter.execute({
      input: "hello path prefix",
      model: "gpt-4o-mini",
      provider: "openai-compatible",
      requestId: "req-prefix",
    });

    expect(result.outputText).toBe("stub:gpt-4o-mini:hello path prefix");
  });

  it("keeps provider timeout active while reading the response body", async () => {
    const baseUrl = await startHeaderOnlyProvider();
    const adapter = new OpenAiCompatibleProviderAdapter({
      adapter: "openai-compatible",
      apiKey: "provider-token",
      baseUrl,
      requestPath: "/v1/chat/completions",
      timeoutMs: 30,
    });

    await expect(
      adapter.execute({
        input: "slow body",
        model: "gpt-4o-mini",
        provider: "openai-compatible",
        requestId: "req-timeout",
      }),
    ).rejects.toThrow("Timed out after 30ms waiting for provider response.");
  });

  it("returns a loopback public URL when bound for container peers", async () => {
    currentProvider = startOpenAiCompatibleStubServer({
      apiKey: "provider-token",
      hostname: "0.0.0.0",
    });

    expect(currentProvider.url.startsWith("http://127.0.0.1:")).toBe(true);

    const response = await fetchHealthWithRetry(currentProvider.url);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      service: "openai-compatible-stub",
      status: "ok",
    });
  });
});
