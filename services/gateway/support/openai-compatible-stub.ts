import { LOCAL_LOOPBACK_HOST } from "@datacore/workspace-tooling/loopback";
import { isPlainJsonObject } from "@datacore/runtime-contracts/json";

export interface OpenAiCompatibleStubRequest {
  readonly body: unknown;
  readonly headers: Readonly<Record<string, string>>;
}

export interface OpenAiCompatibleStubServer {
  readonly requests: OpenAiCompatibleStubRequest[];
  readonly url: string;
  stop(): Promise<void>;
}

interface StubOptions {
  readonly apiKey: string;
  readonly hostname?: string;
  readonly outputPrefix?: string;
  readonly port?: number;
  readonly publicHost?: string;
}

interface StubChatCompletionPayload {
  readonly messages?: readonly {
    readonly content?: string;
    readonly role?: string;
  }[];
  readonly model?: string;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    headers: {
      "content-type": "application/json",
    },
    status,
  });
}

function readBearerToken(request: Request): string | undefined {
  const value = request.headers.get("Authorization")?.trim();
  const match = value ? /^Bearer\s+(.+)$/iu.exec(value) : undefined;
  return match?.[1]?.trim();
}

function mapHeaders(request: Request): Readonly<Record<string, string>> {
  const headers = new Map<string, string>();
  for (const [key, value] of request.headers.entries()) {
    headers.set(key.toLowerCase(), value);
  }
  return Object.fromEntries(headers);
}

function extractPrompt(body: StubChatCompletionPayload): string {
  const prompt = body.messages?.[0]?.content;
  if (typeof prompt !== "string" || !prompt.trim()) {
    throw new Error("Stub provider expected messages[0].content to be a non-empty string.");
  }
  return prompt;
}

function countTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) {
    return 0;
  }
  return trimmed.split(/\s+/u).length;
}

export function startOpenAiCompatibleStubServer(
  options: StubOptions,
): OpenAiCompatibleStubServer {
  const requests: OpenAiCompatibleStubRequest[] = [];
  const hostname = options.hostname ?? LOCAL_LOOPBACK_HOST;

  const server = Bun.serve({
    fetch: async (request) => {
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/health") {
        return jsonResponse({ service: "openai-compatible-stub", status: "ok" });
      }
      if (request.method !== "POST" || url.pathname !== "/v1/chat/completions") {
        return jsonResponse({ error: { message: "Not found." } }, 404);
      }

      if (readBearerToken(request) !== options.apiKey) {
        return jsonResponse({ error: { message: "Unauthorized provider call." } }, 401);
      }

      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: { message: "Invalid JSON." } }, 400);
      }

      if (!isPlainJsonObject(body)) {
        return jsonResponse({ error: { message: "JSON object required." } }, 400);
      }

      const payload = body as StubChatCompletionPayload;
      const prompt = extractPrompt(payload);
      const model = typeof payload.model === "string" && payload.model.trim() ? payload.model : "unknown";
      const outputText = `${options.outputPrefix ?? "stub"}:${model}:${prompt}`;

      requests.push({
        body,
        headers: mapHeaders(request),
      });

      return jsonResponse({
        choices: [
          {
            message: {
              content: outputText,
            },
          },
        ],
        usage: {
          completion_tokens: countTokens(outputText),
          prompt_tokens: countTokens(prompt),
          total_tokens: countTokens(prompt) + countTokens(outputText),
        },
      });
    },
    hostname,
    port: options.port ?? 0,
  });
  const publicHost = options.publicHost ?? (hostname === "0.0.0.0" || hostname === "::" ? LOCAL_LOOPBACK_HOST : hostname);

  return {
    requests,
    url: `http://${publicHost}:${server.port}`,
    async stop(): Promise<void> {
      await server.stop(true);
    },
  };
}

if (import.meta.main) {
  const server = startOpenAiCompatibleStubServer({
    apiKey: process.env.PROVIDER_STUB_API_KEY?.trim() || "provider-stub-token",
    hostname: process.env.PROVIDER_STUB_HOST?.trim() || "0.0.0.0",
    outputPrefix: process.env.PROVIDER_STUB_OUTPUT_PREFIX?.trim() || "stub",
    port: process.env.PROVIDER_STUB_PORT ? Number(process.env.PROVIDER_STUB_PORT) : 43111,
  });

  console.log(`OpenAI-compatible stub listening on ${server.url}`);

  const shutdown = () => {
    void server.stop().finally(() => process.exit(0));
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await new Promise(() => {});
}
